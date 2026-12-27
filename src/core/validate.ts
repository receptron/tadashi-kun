import type { Formalization, Literal } from "./schema.js";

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
  return [
    ...findDuplicates(ids).map((id) => `名前「${id}」が重複しています`),
    ...ids.filter((id) => RESERVED_NAMES.has(id)).map((id) => `名前「${id}」は使えません`),
    ...unknown.map((id) => `述語「${id}」が predicates にありません`),
    ...selfContradictory(formalization).map(
      (id) => `前提「${id}」が、同じ性質を満たすとも満たさないとも言っています`,
    ),
  ];
};
