import { comparisonFormula, labelWithComparison } from "./explain.js";
import { comparisonsOf, quantitiesOf } from "./quantities.js";
import type { Formalization, Permission, Predicate } from "./schema.js";

type Described = { id: string; raw: string; sent: string };

const describedAs = (formalization: Formalization, predicate: Predicate): Described => ({
  id: predicate.id,
  raw: predicate.label.trim(),
  sent: labelWithComparison(formalization, predicate).trim(),
});

type Group = { first: Described; witness: Described | null };

// One representative per description and at most one witness whose plain words differ from it:
// a pair whose plain words agree is sameDescriptions' to tell, and many copies are told once.
const groupedBySent = (described: readonly Described[]): Group[] => [
  ...described
    .reduce((groups, entry) => {
      const group = groups.get(entry.sent);
      if (group === undefined) groups.set(entry.sent, { first: entry, witness: null });
      else if (group.witness === null && entry.raw !== group.first.raw) group.witness = entry;
      return groups;
    }, new Map<string, Group>())
    .values(),
];

// The model tells properties apart only by the description it reads, formula included, so every
// description sent or newly declared must name one property. Some vocabularies that could never be
// confused in practice are refused too; telling them apart would take a guess at what the model reads.
export const sentDescriptionCollisions = (
  formalization: Formalization,
  declared: readonly Predicate[],
): string[] =>
  groupedBySent(
    [...formalization.predicates, ...declared].map((predicate) =>
      describedAs(formalization, predicate),
    ),
  ).flatMap(({ first, witness }) =>
    witness === null
      ? []
      : [
          `述語 ${first.id} と ${witness.id} は、式を添えて送る説明が同じ「${first.sent}」になります。同じ性質なら一つの名前にまとめ、違う性質なら説明を分けてください`,
        ],
  );

// What names a quantity once something is compared: every declared quantity's name and every sent
// formula. With nothing compared there is no interval a plain property could be confused with.
const quantityMarks = (formalization: Formalization): string[] => {
  const comparisons = comparisonsOf(formalization);
  if (comparisons.length === 0) return [];
  return [
    ...quantitiesOf(formalization).map((quantity) => quantity.label.trim()),
    ...comparisons.map((comparison) => comparisonFormula(formalization, comparison).trim()),
  ].filter((mark) => mark.length > 0);
};

type Use = { permission: Permission; predicate: string };

// Each property once, with the first permission that uses it as the one named.
const firstUses = (permissions: readonly Permission[]): Use[] => [
  ...permissions
    .flatMap((permission) =>
      permission.when.map((literal) => ({ permission, predicate: literal.predicate })),
    )
    .reduce(
      (uses, use) => (uses.has(use.predicate) ? uses : uses.set(use.predicate, use)),
      new Map<string, Use>(),
    )
    .values(),
];

// A true-or-false property in a condition cannot stand for a comparison: the search would treat it
// as unrelated to the quantity. One that names a quantity is refused, sent or new, safe ones
// included, because which of them restate a comparison cannot be told from the words.
export const quantityConditions = (
  formalization: Formalization,
  declared: readonly Predicate[],
  permissions: readonly Permission[],
): string[] => {
  const marks = quantityMarks(formalization);
  if (marks.length === 0) return [];
  const plain = new Map(
    [...formalization.predicates, ...declared]
      .filter((predicate) => predicate.comparison === undefined)
      .map((predicate) => [predicate.id, predicate.label.trim()]),
  );
  return firstUses(permissions).flatMap(({ permission, predicate }) => {
    const label = plain.get(predicate);
    const mark = label === undefined ? undefined : marks.find((each) => label.includes(each));
    return mark === undefined
      ? []
      : [
          `許可 ${permission.id} の条件の述語 ${predicate}（「${label}」）は、量「${mark}」に触れています。量の比較は、送った比較の述語かその否定で書いてください`,
        ];
  });
};
