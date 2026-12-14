import type { Assumption, Formalization, Literal, Rule } from "./schema.js";

export const MAX_PREDICATES = 20;

export type Assignment = Record<string, boolean>;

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

const searchAssignment = (
  predicateIds: string[],
  accepts: (assignment: Assignment) => boolean,
  partial: Assignment = {},
): Assignment | null => {
  if (predicateIds.length === 0) return accepts(partial) ? partial : null;
  const [head, ...rest] = predicateIds;
  return (
    searchAssignment(rest, accepts, { ...partial, [head]: false }) ??
    searchAssignment(rest, accepts, { ...partial, [head]: true })
  );
};

export const findWitness = (rules: Rule[], assumption: Assumption): Assignment | null => {
  const predicateIds = predicatesUsedBy(rules, assumption);
  if (predicateIds.length > MAX_PREDICATES) {
    throw new Error(
      `述語が ${predicateIds.length} 個あり、総当たりの上限 ${MAX_PREDICATES} 個を超えています`,
    );
  }
  const accepts = (assignment: Assignment) =>
    assumption.literals.every((literal) => literalHolds(literal, assignment)) &&
    rules.every((rule) => ruleHolds(rule, assignment));
  return searchAssignment(predicateIds, accepts);
};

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
