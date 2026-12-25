import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import { fitsClauseForm, toClauses } from "./clauses.js";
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

export const stepLimit = (predicateIds: string[]): number =>
  predicateIds.length <= ENUMERABLE_PREDICATES ? Infinity : MAX_SEARCH_STEPS;

export const findWitnessWithin = (
  rules: Rule[],
  assumption: Assumption,
  limitFor: (predicateIds: string[]) => number,
): Assignment | null => {
  const predicateIds = predicatesUsedBy(rules, assumption);
  if (predicateIds.length > ENUMERABLE_PREDICATES) assertSearchable(predicateIds);
  if (fitsClauseForm(rules, assumption))
    return firstSatisfying(predicateIds, toClauses(rules, assumption), limitFor(predicateIds));
  if (predicateIds.length <= ENUMERABLE_PREDICATES)
    return firstByEnumeration(predicateIds, satisfiedBy(rules, assumption));
  throw new SearchLimit(
    `条文の条件と結論が多すぎて、検査できる大きさを超えています。${SPLIT_ADVICE}`,
  );
};

export const findWitness = (rules: Rule[], assumption: Assumption): Assignment | null =>
  findWitnessWithin(rules, assumption, stepLimit);

export const minimizeConflict = (rules: Rule[], assumption: Assumption): Rule[] =>
  rules.reduce<Rule[]>((kept, rule) => {
    const withoutRule = kept.filter((candidate) => candidate !== rule);
    return findWitness(withoutRule, assumption) === null ? withoutRule : kept;
  }, rules);

// Every predicate of the formalization, false where the search left it out.
export const completeAssignment = (
  assignment: Assignment,
  formalization: Formalization,
): Assignment =>
  Object.fromEntries(
    formalization.predicates.map((predicate) => [
      predicate.id,
      Object.hasOwn(assignment, predicate.id) && assignment[predicate.id] === true,
    ]),
  );

export const analyze = (formalization: Formalization): Analysis => {
  const assumptions =
    formalization.assumptions.length > 0 ? formalization.assumptions : [DEFAULT_ASSUMPTION];
  const witnesses = assumptions.map((assumption) => findWitness(formalization.rules, assumption));
  const conflicts = assumptions.flatMap((assumption, index) =>
    witnesses[index] === null
      ? [
          {
            assumption,
            ruleIds: minimizeConflict(formalization.rules, assumption).map((rule) => rule.id),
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
