import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import { firstSatisfying, type Assignment, type Clause } from "./search.js";

// Worst-case search is exponential; this bounds one call so a hard input stops instead of hanging.
export const MAX_SEARCH_STEPS = 1_000_000;
// Plain enumeration always finished up to this many predicates, so those inputs get no step limit.
const ENUMERABLE_PREDICATES = 20;
// A rule with `all` becomes one clause per conclusion, each repeating the conditions.
const MAX_CLAUSE_LITERALS = 1_000_000;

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

const negate = (literal: Literal): Literal => ({ ...literal, negated: !literal.negated });

const distinct = (literals: Literal[]): Literal[] => [
  ...new Map(literals.map((literal) => [JSON.stringify(literal), literal])).values(),
];

const ruleClauses = (rule: Rule): Clause[] => {
  const unless = distinct(rule.when.map(negate));
  const then = distinct(rule.then.literals);
  return rule.then.kind === "any"
    ? [distinct([...unless, ...then])]
    : then.map((literal) => distinct([...unless, literal]));
};

const expandedSize = (rule: Rule): number => {
  const when = distinct(rule.when).length;
  const then = distinct(rule.then.literals).length;
  return rule.then.kind === "any" ? when + then : then * (when + 1);
};

const clausesOf = (rules: Rule[], assumption: Assumption): Clause[] => {
  const size = rules.reduce((total, rule) => total + expandedSize(rule), 0);
  if (size > MAX_CLAUSE_LITERALS)
    throw new Error("条文の条件と結論が多すぎて、検査できる大きさを超えています");
  return [...assumption.literals.map((literal) => [literal]), ...rules.flatMap(ruleClauses)];
};

export const stepLimit = (predicateIds: string[]): number =>
  predicateIds.length <= ENUMERABLE_PREDICATES ? Infinity : MAX_SEARCH_STEPS;

export const findWitness = (rules: Rule[], assumption: Assumption): Assignment | null => {
  const predicateIds = predicatesUsedBy(rules, assumption);
  return firstSatisfying(predicateIds, clausesOf(rules, assumption), stepLimit(predicateIds));
};

export const minimizeConflict = (rules: Rule[], assumption: Assumption): Rule[] =>
  rules.reduce<Rule[]>((kept, rule) => {
    const withoutRule = kept.filter((candidate) => candidate !== rule);
    return findWitness(withoutRule, assumption) === null ? withoutRule : kept;
  }, rules);

const completeAssignment = (assignment: Assignment, formalization: Formalization): Assignment =>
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
