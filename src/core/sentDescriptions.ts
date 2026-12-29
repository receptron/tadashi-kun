import { comparisonFormula, labelWithComparison } from "./explain.js";
import { type FoldedAct, foldedActPairs } from "./foldedActs.js";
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

// A sent formula is matched with every space removed, so a copy spaced differently is still a copy;
// a quantity's name is matched as written.
type Mark = { shown: string; kind: "formula" | "quantity" };

export const squeezed = (text: string): string => text.replace(/\s/gu, "");

const carriesFormula = (label: string, formula: string): boolean =>
  squeezed(label).includes(squeezed(formula));

const holds = (label: string, mark: Mark): boolean =>
  mark.kind === "formula" ? carriesFormula(label, mark.shown) : label.includes(mark.shown);

// With nothing compared there is no interval a plain property could be confused with, so nothing
// is reserved.
const marksOf = (formalization: Formalization) => {
  const formulas = comparisonsOf(formalization).map((comparison): Mark => ({
    shown: comparisonFormula(formalization, comparison).trim(),
    kind: "formula",
  }));
  const quantities = quantitiesOf(formalization).map((quantity): Mark => ({
    shown: quantity.label.trim(),
    kind: "quantity",
  }));
  const usable = (marks: Mark[]) =>
    formulas.length === 0 ? [] : marks.filter((mark) => squeezed(mark.shown).length > 0);
  // A new act that copies a formula is told about the formula first.
  return {
    formulas: usable(formulas),
    named: usable([...quantities, ...formulas]),
    formulasFirst: usable([...formulas, ...quantities]),
  };
};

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
  // The marks a sent property may not carry in this role, and those a newly declared one may not.
  sent: Mark[];
  declared: Mark[];
  told: (use: Use, label: string, mark: Mark) => string;
  // A problem that does not come from a mark, told only when no mark is held.
  otherwise?: (use: Use, property: Plain) => string | null;
};

type Plain = { label: string; declared: boolean };

const plainProperties = (
  formalization: Formalization,
  declared: readonly Predicate[],
): Map<string, Plain> =>
  new Map([
    ...formalization.predicates
      .filter((predicate) => predicate.comparison === undefined)
      .map((predicate): [string, Plain] => [
        predicate.id,
        { label: predicate.label.trim(), declared: false },
      ]),
    ...declared
      .filter((predicate) => predicate.comparison === undefined)
      .map((predicate): [string, Plain] => [
        predicate.id,
        { label: predicate.label.trim(), declared: true },
      ]),
  ]);

const roleProblems = (
  plain: Map<string, Plain>,
  permissions: readonly Permission[],
  role: Role,
): string[] =>
  firstUses(permissions, role.inRole).flatMap((use) => {
    const property = plain.get(use.predicate);
    if (property === undefined) return [];
    const marks = property.declared ? role.declared : role.sent;
    const mark = marks.find((each) => holds(property.label, each));
    if (mark !== undefined) return [role.told(use, property.label, mark)];
    const otherwise = role.otherwise?.(use, property) ?? null;
    return otherwise === null ? [] : [otherwise];
  });

const conditionTold = ({ permission, predicate }: Use, label: string, mark: Mark): string =>
  `許可 ${permission.id} の条件の述語 ${predicate}（「${label}」）は、量「${mark.shown}」に触れています。量の比較は、送った比較の述語かその否定で書いてください`;

// When the reading made comparisons of its own, those are as good a way to write the condition.
const conditionToldWithDeclared = (
  { permission, predicate }: Use,
  label: string,
  mark: Mark,
): string =>
  `許可 ${permission.id} の条件の述語 ${predicate}（「${label}」）は、量「${mark.shown}」に触れています。量の比較は、送った比較の述語かその否定か、読み取りで作った比較の述語かその否定で書いてください`;

const actTold = ({ permission, predicate }: Use, label: string, mark: Mark): string =>
  mark.kind === "formula"
    ? `許可 ${permission.id} の行いの述語 ${predicate}（「${label}」）に、比較の式「${mark.shown}」が入っています。してよい行いは、式を含まない性質で書いてください`
    : `許可 ${permission.id} の行いの述語 ${predicate}（「${label}」）は、新しく作った述語で、量「${mark.shown}」に触れています。量に触れる行いは、送った述語で書いてください`;

// The search tells acts apart by id, so an act that is another act with a condition folded into its
// description would never meet the rules that stop that other act.
const foldedActTold = (formalization: Formalization, pairs: readonly FoldedAct[]) => {
  const bases = new Map(pairs.map(({ folded, base }) => [folded, base]));
  return ({ permission, predicate }: Use, property: Plain): string | null => {
    const base = property.declared ? undefined : bases.get(predicate);
    if (base === undefined) return null;
    const baseLabel = formalization.predicates.find(({ id }) => id === base)?.label.trim() ?? "";
    return `許可 ${permission.id} の行いの述語 ${predicate}（「${property.label}」）は、述語 ${base}（「${baseLabel}」）に条件を付けた説明に見えます。行いと条件を別の述語に分けてください`;
  };
};

// A true-or-false property cannot stand for a comparison: the search treats it as unrelated to the
// quantity. So, once something is compared, a condition is a sent comparison (or its negation) or a
// plain property naming no declared quantity and no sent formula; an act carries no sent formula,
// and a newly declared act names no quantity either. With or without comparisons, an act is not a
// sent act with a condition folded into its description. Safe words are refused too: which of them
// fold in a comparison cannot be told from the words.
// `formulas` is the vocabulary the formalize step made: folded acts are found in it alone, so
// quantities a reading added cannot change which sent acts are folded.
export const roleCheckOf = (
  formalization: Formalization,
  declared: readonly Predicate[],
  formulas: Formalization,
): ((permissions: readonly Permission[]) => string[]) => {
  // A comparison the reading declared is a comparison too: its formula and quantity are reserved.
  const marks = marksOf({
    ...formalization,
    predicates: [...formalization.predicates, ...declared],
  });
  const pairs = foldedActPairs(formulas);
  if (marks.formulas.length === 0 && pairs.length === 0) return () => [];
  const folded = foldedActTold(formulas, pairs);
  const plain = plainProperties(formalization, declared);
  const conditions: Role = {
    inRole: (permission) => permission.when,
    sent: marks.named,
    declared: marks.named,
    told: declared.some((predicate) => predicate.comparison !== undefined)
      ? conditionToldWithDeclared
      : conditionTold,
  };
  const acts: Role = {
    inRole: (permission) => [permission.permits],
    sent: marks.formulas,
    declared: marks.formulasFirst,
    told: actTold,
    otherwise: folded,
  };
  return (permissions) => [
    ...roleProblems(plain, permissions, conditions),
    ...roleProblems(plain, permissions, acts),
  ];
};

export const roleProblemsOf = (
  formalization: Formalization,
  declared: readonly Predicate[],
  permissions: readonly Permission[],
  formulas: Formalization,
): string[] => roleCheckOf(formalization, declared, formulas)(permissions);
