import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import { firstSatisfying, type Assignment, type Clause } from "./search.js";

// Worst-case search is exponential; this bounds one call so a hard input stops instead of hanging.
export const MAX_SEARCH_STEPS = 1_000_000;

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

const negate = (literal: Literal): Literal => ({ ...literal, negated: !literal.negated });

const ruleClauses = (rule: Rule): Clause[] => {
  const unless = rule.when.map(negate);
  return rule.then.kind === "any"
    ? [[...unless, ...rule.then.literals]]
    : rule.then.literals.map((literal) => [...unless, literal]);
};

const clausesOf = (rules: Rule[], assumption: Assumption): Clause[] => [
  ...assumption.literals.map((literal) => [literal]),
  ...rules.flatMap(ruleClauses),
];

export const findWitness = (rules: Rule[], assumption: Assumption): Assignment | null =>
  firstSatisfying(
    predicatesUsedBy(rules, assumption),
    clausesOf(rules, assumption),
    MAX_SEARCH_STEPS,
  );

export const minimizeConflict = (rules: Rule[], assumption: Assumption): Rule[] =>
  rules.reduce<Rule[]>((kept, rule) => {
    const withoutRule = kept.filter((candidate) => candidate !== rule);
    return findWitness(withoutRule, assumption) === null ? withoutRule : kept;
  }, rules);

const completeAssignment = (assignment: Assignment, formalization: Formalization): Assignment =>
  Object.fromEntries(
    formalization.predicates.map((predicate) => [predicate.id, assignment[predicate.id] ?? false]),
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
