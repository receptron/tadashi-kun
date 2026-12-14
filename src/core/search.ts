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

const spend = (budget: Budget): void => {
  budget.remaining -= 1;
  if (budget.remaining < 0)
    throw new Error(
      `検査を終えられませんでした（組み合わせが多く、上限 ${budget.limit} 手のうちに調べ終わりませんでした）。文書を分けて検査すると、分けた部分どうしにまたがる矛盾は見つけられません`,
    );
};

// Unit propagation: re-examines only the clauses that mention a newly set predicate.
// Every clause it looks at costs one step, so the limit bounds the time, not just the decisions.
const propagate = (
  problem: Problem,
  values: Values,
  seed: Clause[],
  budget: Budget,
): Values | null => {
  const forced = new Map(values);
  const queue = [...seed];
  for (let clause = queue.pop(); clause !== undefined; clause = queue.pop()) {
    spend(budget);
    const state = clauseState(clause, forced);
    if (state === "falsified") return null;
    if (typeof state === "string") continue;
    forced.set(state.predicate, !state.negated);
    problem.occurrences.get(state.predicate)?.forEach((affected) => queue.push(affected));
  }
  return forced;
};

// Values only grow down a branch, so a clause satisfied before index `from` stays satisfied and
// the scan resumes where the parent's stopped.
const firstOpen = (problem: Problem, values: Values, from: number, budget: Budget): number => {
  const offset = problem.clauses.slice(from).findIndex((clause) => {
    spend(budget);
    return clauseState(clause, values) === "open";
  });
  return offset < 0 ? -1 : from + offset;
};

type Branch = { values: Values; seed: Clause[]; from: number };

// DPLL: free to branch in any order, since it only answers whether `values` can be extended.
// The values it returns satisfy every clause; a predicate it left unset may take either value.
const satisfying = (problem: Problem, branch: Branch, budget: Budget): Values | null => {
  const forced = propagate(problem, branch.values, branch.seed, budget);
  if (forced === null) return null;
  const index = firstOpen(problem, forced, branch.from, budget);
  const literal = problem.clauses[index]?.find((open) => literalValue(open, forced) === undefined);
  if (literal === undefined) return forced;
  const seed = problem.occurrences.get(literal.predicate) ?? [];
  const take = (value: boolean) => ({
    values: new Map(forced).set(literal.predicate, value),
    seed,
    from: index,
  });
  return (
    satisfying(problem, take(!literal.negated), budget) ??
    satisfying(problem, take(literal.negated), budget)
  );
};

const fromScratch = (problem: Problem, values: Values): Branch => ({
  values,
  seed: problem.clauses,
  from: 0,
});

export const assertSearchable = (predicateIds: string[]): void => {
  if (predicateIds.length > MAX_SEARCH_PREDICATES)
    throw new Error(
      `述語が ${predicateIds.length} 個あり、扱える上限 ${MAX_SEARCH_PREDICATES} 個を超えています`,
    );
};

type Progress = { fixed: Values; model: Values };

// Keeps `model` a full solution that agrees with `fixed`, so an id the model already leaves false
// costs no search; only an id the model sets true needs asking whether false still works.
const fixNext =
  (problem: Problem, budget: Budget) =>
  (progress: Progress, id: string): Progress => {
    const { fixed, model } = progress;
    if (fixed.has(id)) return progress;
    const withFalse = new Map(fixed).set(id, false);
    if (model.get(id) !== true) return { fixed: withFalse, model: new Map(model).set(id, false) };
    const other = satisfying(problem, fromScratch(problem, withFalse), budget);
    if (other !== null) return { fixed: withFalse, model: other };
    return { fixed: new Map(fixed).set(id, true), model };
  };

// Lexicographically first solution of one group of clauses that share no predicate with the rest.
const firstOfComponent = (ids: string[], clauses: Clause[], budget: Budget): Values | null => {
  const problem = problemOf(clauses);
  const forced = propagate(problem, new Map(), problem.clauses, budget);
  if (forced === null) return null;
  const model = satisfying(problem, fromScratch(problem, forced), budget);
  if (model === null) return null;
  return ids.reduce(fixNext(problem, budget), { fixed: forced, model }).fixed;
};

const findRoot = (parents: Map<string, string>, id: string): string => {
  const parent = parents.get(id) ?? id;
  if (parent === id) return id;
  const root = findRoot(parents, parent);
  parents.set(id, root);
  return root;
};

// Groups clauses that are linked through shared predicates; groups never constrain each other.
const componentsOf = (clauses: Clause[]): Clause[][] => {
  const parents = new Map<string, string>();
  clauses.forEach((clause) =>
    clause.forEach((literal) =>
      parents.set(findRoot(parents, literal.predicate), findRoot(parents, clause[0].predicate)),
    ),
  );
  const groups = new Map<string, Clause[]>();
  clauses.forEach((clause) => {
    const key = findRoot(parents, clause[0].predicate);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [clause]);
    else group.push(clause);
  });
  return [...groups.values()];
};

// The first assignment in plain enumeration order (ids in the given order, false before true).
// Independent groups are solved apart and merged, since the first solution of the whole is the
// first solution of each group side by side.
export const firstSatisfying = (
  predicateIds: string[],
  clauses: Clause[],
  maxSteps: number,
): Assignment | null => {
  assertSearchable(predicateIds);
  if (clauses.some((clause) => clause.length === 0)) return null;
  const budget = { remaining: maxSteps, limit: maxSteps };
  const solved = componentsOf(clauses).map((group) => {
    const used = new Set(group.flatMap((clause) => clause.map((literal) => literal.predicate)));
    return firstOfComponent(
      predicateIds.filter((id) => used.has(id)),
      group,
      budget,
    );
  });
  if (solved.some((values) => values === null)) return null;
  const merged = new Map(solved.flatMap((values) => [...(values ?? new Map()).entries()]));
  return Object.fromEntries(predicateIds.map((id) => [id, merged.get(id) === true]));
};
