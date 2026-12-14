import type { Literal } from "./schema.js";

export type Assignment = Record<string, boolean>;

// A clause holds when at least one of its literals holds.
export type Clause = Literal[];

type Values = Map<string, boolean>;
type Budget = { remaining: number; limit: number };
type ClauseState = "satisfied" | "falsified" | "open" | Literal;
type Pass = "conflict" | "changed" | "stable";

// Each pending decision is one stack frame, so this bounds the recursion depth.
export const MAX_SEARCH_PREDICATES = 1000;

const literalValue = (literal: Literal, values: Values): boolean | undefined => {
  const value = values.get(literal.predicate);
  return value === undefined ? undefined : value !== literal.negated;
};

const clauseState = (clause: Clause, values: Values): ClauseState => {
  const open = clause.filter((literal) => literalValue(literal, values) === undefined);
  if (clause.some((literal) => literalValue(literal, values) === true)) return "satisfied";
  if (open.length === 0) return "falsified";
  return open.length === 1 ? open[0] : "open";
};

const propagationPass = (clauses: Clause[], forced: Values): Pass =>
  clauses.reduce<Pass>((result, clause) => {
    if (result === "conflict") return result;
    const state = clauseState(clause, forced);
    if (state === "falsified") return "conflict";
    if (typeof state === "string") return result;
    forced.set(state.predicate, !state.negated);
    return "changed";
  }, "stable");

// Sets every literal that is the last open one in its clause; null when a clause cannot hold.
const propagate = (clauses: Clause[], values: Values): Values | null => {
  const forced = new Map(values);
  let pass = propagationPass(clauses, forced);
  while (pass === "changed") pass = propagationPass(clauses, forced);
  return pass === "conflict" ? null : forced;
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
const satisfiable = (clauses: Clause[], values: Values, budget: Budget): boolean => {
  spend(budget);
  const forced = propagate(clauses, values);
  if (forced === null) return false;
  const literal = branchLiteral(clauses, forced);
  if (literal === undefined) return true;
  const holds = new Map(forced).set(literal.predicate, !literal.negated);
  const fails = new Map(forced).set(literal.predicate, literal.negated);
  return satisfiable(clauses, holds, budget) || satisfiable(clauses, fails, budget);
};

const assertSearchable = (predicateIds: string[]): void => {
  if (predicateIds.length > MAX_SEARCH_PREDICATES)
    throw new Error(
      `述語が ${predicateIds.length} 個あり、扱える上限 ${MAX_SEARCH_PREDICATES} 個を超えています`,
    );
};

// The first assignment in plain enumeration order (ids in the given order, false before true):
// each id stays false whenever the assignment fixed so far can still be completed with it false.
export const firstSatisfying = (
  predicateIds: string[],
  clauses: Clause[],
  maxSteps: number,
): Assignment | null => {
  assertSearchable(predicateIds);
  const budget = { remaining: maxSteps, limit: maxSteps };
  if (!satisfiable(clauses, new Map(), budget)) return null;
  const constrained = new Set(clauses.flat().map((literal) => literal.predicate));
  const fixed = predicateIds.reduce<Values>((values, id) => {
    values.set(id, false);
    if (constrained.has(id) && !satisfiable(clauses, values, budget)) values.set(id, true);
    return values;
  }, new Map());
  return Object.fromEntries(fixed);
};
