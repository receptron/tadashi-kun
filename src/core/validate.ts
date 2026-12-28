import { comparisonsOf, quantitiesOf } from "./quantities.js";
import { isComparableValue, quantityValues } from "./quantityIntervals.js";
import type { Assumption, Formalization, Literal, Quantity } from "./schema.js";

const RESERVED_NAMES = new Set([
  "Type",
  "Prop",
  "Sort",
  "True",
  "False",
  "Nat",
  "List",
  "Fin",
  "Bool",
  "Decidable",
  "Entity",
  "witness",
  "t",
  "fun",
  "have",
  "by",
  "theorem",
  "def",
  "instance",
  "example",
  "let",
  "if",
  "then",
  "else",
  "match",
  "with",
  "do",
  "at",
  "from",
  "in",
  "show",
  "open",
  "namespace",
  "section",
  "end",
  "where",
  "deriving",
  "structure",
  "class",
  "variable",
]);

// One pass, so joining many sections' rules stays quick; names come in the order they repeat.
export const findDuplicates = (ids: string[]): string[] => {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  ids.forEach((id) => {
    if (seen.has(id)) repeated.add(id);
    seen.add(id);
  });
  return [...repeated];
};

const literalsOf = (formalization: Formalization): Literal[] => [
  ...formalization.rules.flatMap((rule) => [...rule.when, ...rule.then.literals]),
  ...formalization.assumptions.flatMap((assumption) => assumption.literals),
];

const allIds = (formalization: Formalization): string[] => [
  ...formalization.predicates.map((predicate) => predicate.id),
  ...quantitiesOf(formalization).map((quantity) => quantity.id),
  ...formalization.rules.map((rule) => rule.id),
  ...formalization.assumptions.map((assumption) => assumption.id),
];

// An assumption with A and not-A is false by itself; no article could be blamed for it.
const selfContradictory = (formalization: Formalization): string[] =>
  formalization.assumptions
    .filter((assumption) =>
      assumption.literals.some((literal) =>
        assumption.literals.some(
          (other) => other.predicate === literal.predicate && other.negated !== literal.negated,
        ),
      ),
    )
    .map((assumption) => assumption.id);

const assignmentOf = (assumption: Assumption) =>
  Object.fromEntries(assumption.literals.map((literal) => [literal.predicate, !literal.negated]));

// An assumption whose comparisons no value meets would fail with no rule at all, and the result
// would read as a conflict no article caused; it is the assumption that is wrong.
const impossibleQuantities = (formalization: Formalization, contradictory: string[]): string[] => {
  const comparisons = comparisonsOf(formalization);
  if (comparisons.length === 0) return [];
  return formalization.assumptions
    .filter((assumption) => !contradictory.includes(assumption.id))
    .filter((assumption) => quantityValues(comparisons, assignmentOf(assumption)) === null)
    .map((assumption) => assumption.id);
};

const quantityKey = (quantity: Quantity): string =>
  JSON.stringify([quantity.label.trim(), quantity.unit.trim()]);

// Two ids for one name and unit get separate values, which hides every conflict between them.
const sameQuantities = (formalization: Formalization): string[] => {
  const quantities = quantitiesOf(formalization);
  return findDuplicates(quantities.map(quantityKey)).flatMap((key) => {
    const first = quantities.find((quantity) => quantityKey(quantity) === key);
    return first === undefined
      ? []
      : [
          `量「${first.label}」（単位「${first.unit}」）が二つの名前に付いています。同じ量なら一つの名前にまとめ、違う量なら名前か単位を分けてください`,
        ];
  });
};

const quantityProblems = (formalization: Formalization): string[] => {
  const declared = new Set(quantitiesOf(formalization).map((quantity) => quantity.id));
  const comparisons = comparisonsOf(formalization);
  return [
    ...[...new Set(comparisons.map((comparison) => comparison.quantity))]
      .filter((id) => !declared.has(id))
      .map((id) => `量「${id}」が quantities にありません`),
    ...comparisons
      .filter((comparison) => !isComparableValue(comparison.value))
      .map(
        (comparison) =>
          `述語「${comparison.predicate}」の比べる値が、正確に扱える範囲の整数ではありません`,
      ),
    ...sameQuantities(formalization),
  ];
};

// Two names for one description get separate truth values, which hides every conflict between them.
export const sameDescriptions = (formalization: Formalization): string[] =>
  findDuplicates(formalization.predicates.map((predicate) => predicate.label.trim())).map(
    (label) =>
      `述語の説明「${label}」が二つの名前に付いています。同じ性質なら一つの名前にまとめ、違う性質なら説明を分けてください`,
  );

export const validateFormalization = (formalization: Formalization): string[] => {
  const ids = allIds(formalization);
  const predicateIds = new Set(formalization.predicates.map((predicate) => predicate.id));
  const unknown = [
    ...new Set(literalsOf(formalization).map((literal) => literal.predicate)),
  ].filter((id) => !predicateIds.has(id));
  const contradictory = selfContradictory(formalization);
  return [
    ...findDuplicates(ids).map((id) => `名前「${id}」が重複しています`),
    ...ids.filter((id) => RESERVED_NAMES.has(id)).map((id) => `名前「${id}」は使えません`),
    ...unknown.map((id) => `述語「${id}」が predicates にありません`),
    ...contradictory.map((id) => `前提「${id}」が、同じ性質を満たすとも満たさないとも言っています`),
    ...quantityProblems(formalization),
    ...impossibleQuantities(formalization, contradictory).map(
      (id) => `前提「${id}」の量の比べ方を、同時に満たす値がありません`,
    ),
  ];
};
