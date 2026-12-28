import { comparisonFormula, labelWithComparison } from "./explain.js";
import { comparisonsOf, quantitiesOf } from "./quantities.js";
import type { Formalization, Literal, Permission, Predicate } from "./schema.js";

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

// The sent formulas, and with them every declared quantity's name for a condition. With nothing
// compared there is no interval a plain property could be confused with, so nothing is reserved.
const sentFormulas = (formalization: Formalization): string[] =>
  comparisonsOf(formalization).map((comparison) => comparisonFormula(formalization, comparison));

const conditionMarks = (formalization: Formalization): string[] =>
  sentFormulas(formalization).length === 0
    ? []
    : [
        ...quantitiesOf(formalization).map((quantity) => quantity.label),
        ...sentFormulas(formalization),
      ];

type Use = { permission: Permission; predicate: string };

// Each property once, with the first permission that uses it in the role as the one named.
const firstUses = (
  permissions: readonly Permission[],
  inRole: (permission: Permission) => Literal[],
): Use[] => [
  ...permissions
    .flatMap((permission) =>
      inRole(permission).map((literal) => ({ permission, predicate: literal.predicate })),
    )
    .reduce(
      (uses, use) => (uses.has(use.predicate) ? uses : uses.set(use.predicate, use)),
      new Map<string, Use>(),
    )
    .values(),
];

type Role = {
  inRole: (permission: Permission) => Literal[];
  marks: string[];
  told: (use: Use, label: string, mark: string) => string;
};

const roleProblems = (
  formalization: Formalization,
  declared: readonly Predicate[],
  permissions: readonly Permission[],
  role: Role,
): string[] => {
  const marks = role.marks.map((mark) => mark.trim()).filter((mark) => mark.length > 0);
  if (marks.length === 0) return [];
  const plain = new Map(
    [...formalization.predicates, ...declared]
      .filter((predicate) => predicate.comparison === undefined)
      .map((predicate) => [predicate.id, predicate.label.trim()]),
  );
  return firstUses(permissions, role.inRole).flatMap((use) => {
    const label = plain.get(use.predicate);
    const mark = label === undefined ? undefined : marks.find((each) => label.includes(each));
    return label === undefined || mark === undefined ? [] : [role.told(use, label, mark)];
  });
};

// A true-or-false property cannot stand for a comparison: the search treats it as unrelated to the
// quantity. So, once something is compared, a condition is a sent comparison (or its negation) or a
// plain property naming no declared quantity and no sent formula, and an act carries no sent formula.
// Safe words are refused too: which of them restate a comparison cannot be told from the words.
export const roleProblemsOf = (
  formalization: Formalization,
  declared: readonly Predicate[],
  permissions: readonly Permission[],
): string[] => [
  ...roleProblems(formalization, declared, permissions, {
    inRole: (permission) => permission.when,
    marks: conditionMarks(formalization),
    told: ({ permission, predicate }, label, mark) =>
      `許可 ${permission.id} の条件の述語 ${predicate}（「${label}」）は、量「${mark}」に触れています。量の比較は、送った比較の述語かその否定で書いてください`,
  }),
  ...roleProblems(formalization, declared, permissions, {
    inRole: (permission) => [permission.permits],
    marks: sentFormulas(formalization),
    told: ({ permission, predicate }, label, mark) =>
      `許可 ${permission.id} の行いの述語 ${predicate}（「${label}」）に、比較の式「${mark}」が入っています。してよい行いは、式を含まない性質で書いてください`,
  }),
];
