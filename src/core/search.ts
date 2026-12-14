import type { Literal } from "./schema.js";

export type Assignment = Record<string, boolean>;

// A clause holds when at least one of its literals holds.
export type Clause = Literal[];

type Values = Map<string, boolean>;
type Problem = { clauses: Clause[]; occurrences: Map<string, Clause[]> };
type Budget = { remaining: number; limit: number };
type ClauseState = "satisfied" | "falsified" | "open" | Literal;

// Each pending decision is one stack frame, so this bounds the recursion depth.
export const MAX_SEARCH_PREDICATES = 1000;

const literalValue = (literal: Literal, values: Values): boolean | undefined => {
  const value = values.get(literal.predicate);
  return value === undefined ? undefined : value !== literal.negated;
};

const clauseState = (clause: Clause, values: Values): ClauseState => {
  if (clause.some((literal) => literalValue(literal, values) === true)) return "satisfied";
  const open = clause.filter((literal) => literalValue(literal, values) === undefined);
  if (open.length === 0) return "falsified";
  return open.length === 1 ? open[0] : "open";
};

const problemOf = (clauses: Clause[]): Problem => {
  const occurrences = new Map<string, Clause[]>();
  clauses.forEach((clause) =>
    clause.forEach((literal) => {
      const list = occurrences.get(literal.predicate);
      if (list === undefined) occurrences.set(literal.predicate, [clause]);
      else list.push(clause);
    }),
  );
  return { clauses, occurrences };
};

// Unit propagation: re-examines only the clauses that mention a newly set predicate.
const propagate = (problem: Problem, values: Values): Values | null => {
  const forced = new Map(values);
  const queue = [...problem.clauses];
  for (let clause = queue.pop(); clause !== undefined; clause = queue.pop()) {
    const state = clauseState(clause, forced);
    if (state === "falsified") return null;
    if (typeof state === "string") continue;
    forced.set(state.predicate, !state.negated);
    problem.occurrences.get(state.predicate)?.forEach((affected) => queue.push(affected));
  }
  return forced;
};

const spend = (budget: Budget): void => {
  budget.remaining -= 1;
  if (budget.remaining < 0)
    throw new Error(
      `検査を終えられませんでした（組み合わせが多く、上限 ${budget.limit} 手のうちに調べ終わりませんでした）。文書を分けて検査すると、分けた部分どうしにまたがる矛盾は見つけられません`,
    );
};

const branchLiteral = (clauses: Clause[], values: Values): Literal | undefined =>
  clauses
    .find((clause) => clauseState(clause, values) === "open")
    ?.find((literal) => literalValue(literal, values) === undefined);

// DPLL: free to branch in any order, since it only answers whether `values` can be extended.
const satisfiable = (problem: Problem, values: Values, budget: Budget): boolean => {
  spend(budget);
  const forced = propagate(problem, values);
  if (forced === null) return false;
  const literal = branchLiteral(problem.clauses, forced);
  if (literal === undefined) return true;
  const holds = new Map(forced).set(literal.predicate, !literal.negated);
  const fails = new Map(forced).set(literal.predicate, literal.negated);
  return satisfiable(problem, holds, budget) || satisfiable(problem, fails, budget);
};

const assertSearchable = (predicateIds: string[]): void => {
  if (predicateIds.length > MAX_SEARCH_PREDICATES)
    throw new Error(
      `述語が ${predicateIds.length} 個あり、扱える上限 ${MAX_SEARCH_PREDICATES} 個を超えています`,
    );
};

// The first assignment in plain enumeration order (ids in the given order, false before true).
// Values forced before any choice hold in every solution, so they are fixed up front; every
// other id stays false whenever the assignment fixed so far can still be completed with it.
export const firstSatisfying = (
  predicateIds: string[],
  clauses: Clause[],
  maxSteps: number,
): Assignment | null => {
  assertSearchable(predicateIds);
  const problem = problemOf(clauses);
  const budget = { remaining: maxSteps, limit: maxSteps };
  const forced = propagate(problem, new Map());
  if (forced === null || !satisfiable(problem, forced, budget)) return null;
  const fixed = predicateIds.reduce<Values>((values, id) => {
    if (values.has(id)) return values;
    values.set(id, false);
    if (problem.occurrences.has(id) && !satisfiable(problem, values, budget)) values.set(id, true);
    return values;
  }, forced);
  return Object.fromEntries(predicateIds.map((id) => [id, fixed.get(id) === true]));
};
