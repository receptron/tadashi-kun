import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import { fitsClauseForm, toClauses } from "./clauses.js";
import {
  comparisonProblems,
  copiedComparison,
  comparisonsAmong,
  comparisonsOf,
  comparisonTable,
} from "./quantities.js";
import {
  comparisonHolds,
  quantityClauses,
  quantityClauseSize,
  quantityValues,
  type QuantityComparison,
} from "./quantityIntervals.js";
import {
  assertSearchable,
  firstSatisfying,
  SearchLimit,
  SPLIT_ADVICE,
  type Assignment,
} from "./search.js";

// Worst-case search is exponential; one step is one literal the search looks at, so this bounds
// the search time of one call (not the preparation), and a hard input stops with a plain message.
export const MAX_SEARCH_STEPS = 10_000_000;
// Plain enumeration always finished up to this many predicates, so those inputs get no step limit.
const ENUMERABLE_PREDICATES = 20;

export type Conflict = {
  assumption: Assumption;
  ruleIds: string[];
};

export type Analysis = {
  assumptions: Assumption[];
  conflicts: Conflict[];
  model: Assignment[] | null;
};

export const DEFAULT_ASSUMPTION: Assumption = {
  id: "someEntity",
  description: "対象が少なくとも一つある",
  literals: [],
};

export const literalHolds = (literal: Literal, assignment: Assignment): boolean =>
  Object.hasOwn(assignment, literal.predicate) &&
  assignment[literal.predicate] === !literal.negated;

export const ruleHolds = (rule: Rule, assignment: Assignment): boolean => {
  const applies = rule.when.every((literal) => literalHolds(literal, assignment));
  if (!applies) return true;
  const holds = (literal: Literal) => literalHolds(literal, assignment);
  return rule.then.kind === "all"
    ? rule.then.literals.every(holds)
    : rule.then.literals.some(holds);
};

const predicatesUsedBy = (rules: Rule[], assumption: Assumption): string[] => {
  const literals = [
    ...rules.flatMap((rule) => [...rule.when, ...rule.then.literals]),
    ...assumption.literals,
  ];
  return [...new Set(literals.map((literal) => literal.predicate))].sort();
};

// Plain enumeration needs no clause form, so it still answers when that form would be too large.
const firstByEnumeration = (
  predicateIds: string[],
  accepts: (assignment: Assignment) => boolean,
  partial: Assignment = {},
): Assignment | null => {
  if (predicateIds.length === 0) return accepts(partial) ? partial : null;
  const [head, ...rest] = predicateIds;
  return (
    firstByEnumeration(rest, accepts, { ...partial, [head]: false }) ??
    firstByEnumeration(rest, accepts, { ...partial, [head]: true })
  );
};

const satisfiedBy = (rules: Rule[], assumption: Assumption) => (assignment: Assignment) =>
  assumption.literals.every((literal) => literalHolds(literal, assignment)) &&
  rules.every((rule) => ruleHolds(rule, assignment));

// Enumeration sees whole assignments, so the interval rule is checked on each directly.
const realizableBy =
  (rules: Rule[], assumption: Assumption, comparisons: QuantityComparison[]) =>
  (assignment: Assignment) =>
    satisfiedBy(rules, assumption)(assignment) && quantityValues(comparisons, assignment) !== null;

const TOO_LARGE = `条文の条件と結論が多すぎて、検査できる大きさを超えています。${SPLIT_ADVICE}`;

// The quantities' background clauses join the rules' own, counted together before either is built.
const findWithComparisons = (
  rules: Rule[],
  assumption: Assumption,
  maxSteps: number,
  { predicateIds, comparisons }: { predicateIds: string[]; comparisons: QuantityComparison[] },
): Assignment | null => {
  if (fitsClauseForm(rules, assumption, quantityClauseSize(comparisons)))
    return firstSatisfying(
      predicateIds,
      [...toClauses(rules, assumption), ...quantityClauses(comparisons)],
      maxSteps,
    );
  if (predicateIds.length <= ENUMERABLE_PREDICATES)
    return firstByEnumeration(predicateIds, realizableBy(rules, assumption, comparisons));
  throw new SearchLimit(TOO_LARGE);
};

export const stepLimit = (predicateIds: string[]): number =>
  predicateIds.length <= ENUMERABLE_PREDICATES ? Infinity : MAX_SEARCH_STEPS;

export const findWitnessWithin = (
  rules: Rule[],
  assumption: Assumption,
  limitFor: (predicateIds: string[]) => number,
  allComparisons: readonly QuantityComparison[] = [],
): Assignment | null => {
  const predicateIds = predicatesUsedBy(rules, assumption);
  if (predicateIds.length > ENUMERABLE_PREDICATES) assertSearchable(predicateIds);
  const comparisons = comparisonsAmong(allComparisons, predicateIds);
  if (comparisons.length > 0)
    return findWithComparisons(rules, assumption, limitFor(predicateIds), {
      predicateIds,
      comparisons,
    });
  if (fitsClauseForm(rules, assumption))
    return firstSatisfying(predicateIds, toClauses(rules, assumption), limitFor(predicateIds));
  if (predicateIds.length <= ENUMERABLE_PREDICATES)
    return firstByEnumeration(predicateIds, satisfiedBy(rules, assumption));
  throw new SearchLimit(TOO_LARGE);
};

// Comparisons may come from outside (the browser entry): copied once, and only the copy is checked
// and searched, so a getter cannot answer the check and the search differently.
const checkedComparisons = (
  comparisons: readonly QuantityComparison[],
): readonly QuantityComparison[] => {
  const copied = comparisons.map(copiedComparison);
  const problems = comparisonProblems(copied);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  return copied;
};

export const findWitness = (
  rules: Rule[],
  assumption: Assumption,
  comparisons: readonly QuantityComparison[] = [],
): Assignment | null =>
  findWitnessWithin(rules, assumption, stepLimit, checkedComparisons(comparisons));

export const minimizeConflict = (
  rules: Rule[],
  assumption: Assumption,
  comparisons: readonly QuantityComparison[] = [],
): Rule[] => {
  const checked = checkedComparisons(comparisons);
  return rules.reduce<Rule[]>((kept, rule) => {
    const withoutRule = kept.filter((candidate) => candidate !== rule);
    return findWitnessWithin(withoutRule, assumption, stepLimit, checked) === null
      ? withoutRule
      : kept;
  }, rules);
};

const assignedTrue = (assignment: Assignment, predicateId: string): boolean =>
  Object.hasOwn(assignment, predicateId) && assignment[predicateId] === true;

// Every predicate of the formalization, false where the search left it out; a comparison is
// decided by a value that fits the given ones instead, since false could break the interval rule.
export const completeAssignment = (
  assignment: Assignment,
  formalization: Formalization,
): Assignment => {
  const comparisons = comparisonsOf(formalization);
  if (comparisons.length === 0)
    return Object.fromEntries(
      formalization.predicates.map((predicate) => [
        predicate.id,
        assignedTrue(assignment, predicate.id),
      ]),
    );
  const values = quantityValues(comparisons, assignment);
  if (values === null) throw new Error("比較の述語の真偽に合う量の値がありません");
  const byPredicate = comparisonTable(comparisons);
  return Object.fromEntries(
    formalization.predicates.map((predicate) => {
      const comparison = byPredicate.get(predicate.id);
      return [
        predicate.id,
        comparison === undefined
          ? assignedTrue(assignment, predicate.id)
          : comparisonHolds(comparison, values[comparison.quantity]),
      ];
    }),
  );
};

export const analyze = (formalization: Formalization): Analysis => {
  const assumptions =
    formalization.assumptions.length > 0 ? formalization.assumptions : [DEFAULT_ASSUMPTION];
  const comparisons = comparisonsOf(formalization);
  const witnesses = assumptions.map((assumption) =>
    findWitness(formalization.rules, assumption, comparisons),
  );
  const conflicts = assumptions.flatMap((assumption, index) =>
    witnesses[index] === null
      ? [
          {
            assumption,
            ruleIds: minimizeConflict(formalization.rules, assumption, comparisons).map(
              (rule) => rule.id,
            ),
          },
        ]
      : [],
  );
  const model =
    conflicts.length === 0
      ? witnesses.map((witness) => completeAssignment(witness ?? {}, formalization))
      : null;
  return { assumptions, conflicts, model };
};
