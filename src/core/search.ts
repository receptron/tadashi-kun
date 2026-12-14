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

// One step is one clause looked at or one value copied, so the limit bounds the time of a call.
const spend = (budget: Budget, cost = 1): void => {
  budget.remaining -= cost;
  if (budget.remaining < 0)
    throw new Error(
      `検査を終えられませんでした（組み合わせが多く、上限 ${budget.limit} 手のうちに調べ終わりませんでした）。文書を分けて検査すると、分けた部分どうしにまたがる矛盾は見つけられません`,
    );
};

const copyValues = (values: Values, budget: Budget): Values => {
  spend(budget, values.size);
  return new Map(values);
};

// One map of values for the whole search, with the order they were set in, so backtracking
// undoes assignments instead of copying the map at every decision.
type Trail = { values: Values; order: string[] };

const assign = (trail: Trail, id: string, value: boolean): void => {
  trail.values.set(id, value);
  trail.order.push(id);
};

const undoTo = (trail: Trail, length: number): void => {
  trail.order.splice(length).forEach((id) => trail.values.delete(id));
};

// Lists still to look at, each with a cursor, so a list is never copied and an entry costs a step
// only when it is actually looked at.
type Frame = { list: Clause[]; next: number };

const nextQueued = (frames: Frame[]): Clause | undefined => {
  while (frames.length > 0) {
    const top = frames[frames.length - 1];
    if (top.next < top.list.length) {
      top.next += 1;
      return top.list[top.next - 1];
    }
    frames.pop();
  }
  return undefined;
};

// Unit propagation: re-examines only the clauses that mention a newly set predicate.
// Leaves what it set on the trail; the caller undoes it on failure.
const propagate = (problem: Problem, trail: Trail, seed: Clause[], budget: Budget): boolean => {
  const frames: Frame[] = [{ list: seed, next: 0 }];
  for (let clause = nextQueued(frames); clause !== undefined; clause = nextQueued(frames)) {
    spend(budget);
    const state = clauseState(clause, trail.values);
    if (state === "falsified") return false;
    if (typeof state === "string") continue;
    assign(trail, state.predicate, !state.negated);
    frames.push({ list: problem.occurrences.get(state.predicate) ?? [], next: 0 });
  }
  return true;
};

// Values only grow down a branch, so a clause satisfied before index `from` stays satisfied and
// the scan resumes where the parent's stopped, without copying the rest of the list.
const firstOpen = (problem: Problem, values: Values, from: number, budget: Budget): number => {
  for (let index = from; index < problem.clauses.length; index += 1) {
    spend(budget);
    if (clauseState(problem.clauses[index], values) === "open") return index;
  }
  return -1;
};

type Branch = { seed: Clause[]; from: number };

const tryValue = (
  problem: Problem,
  trail: Trail,
  literal: Literal,
  value: boolean,
  from: number,
  budget: Budget,
): boolean => {
  const mark = trail.order.length;
  assign(trail, literal.predicate, value);
  const seed = problem.occurrences.get(literal.predicate) ?? [];
  if (satisfying(problem, trail, { seed, from }, budget)) return true;
  undoTo(trail, mark);
  return false;
};

// DPLL: free to branch in any order, since it only answers whether the trail can be extended.
// On success the trail's values satisfy every clause (an unset predicate may take either value);
// on failure the trail is as it was.
function satisfying(problem: Problem, trail: Trail, branch: Branch, budget: Budget): boolean {
  const mark = trail.order.length;
  if (propagate(problem, trail, branch.seed, budget)) {
    const index = firstOpen(problem, trail.values, branch.from, budget);
    const literal = problem.clauses[index]?.find(
      (open) => literalValue(open, trail.values) === undefined,
    );
    if (literal === undefined) return true;
    if (tryValue(problem, trail, literal, !literal.negated, index, budget)) return true;
    if (tryValue(problem, trail, literal, literal.negated, index, budget)) return true;
  }
  undoTo(trail, mark);
  return false;
}

// Whether `values` extends to a solution, and if so one such solution.
const solutionFrom = (problem: Problem, values: Values, budget: Budget): Values | null => {
  const trail = { values: copyValues(values, budget), order: [] };
  return satisfying(problem, trail, { seed: problem.clauses, from: 0 }, budget)
    ? trail.values
    : null;
};

export const assertSearchable = (predicateIds: string[]): void => {
  if (predicateIds.length > MAX_SEARCH_PREDICATES)
    throw new Error(
      `述語が ${predicateIds.length} 個あり、扱える上限 ${MAX_SEARCH_PREDICATES} 個を超えています`,
    );
};

type Progress = { fixed: Values; model: Values };

// Keeps `model` a full solution that agrees with `fixed`, so an id the model already leaves false
// costs no search; only an id the model sets true needs asking whether false still works.
// Both maps are updated in place: copying them per id would cost more than the search.
const fixNext =
  (problem: Problem, budget: Budget) =>
  (progress: Progress, id: string): Progress => {
    if (progress.fixed.has(id)) return progress;
    progress.fixed.set(id, false);
    if (progress.model.get(id) !== true) {
      progress.model.set(id, false);
      return progress;
    }
    const other = solutionFrom(problem, progress.fixed, budget);
    if (other !== null) return { fixed: progress.fixed, model: other };
    progress.fixed.set(id, true);
    return progress;
  };

// Lexicographically first solution of one group of clauses that share no predicate with the rest.
const firstOfComponent = (ids: string[], clauses: Clause[], budget: Budget): Values | null => {
  const problem = problemOf(clauses);
  const model = solutionFrom(problem, new Map(), budget);
  if (model === null) return null;
  return ids.reduce(fixNext(problem, budget), { fixed: new Map(), model }).fixed;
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

// What is left to decide once the facts every solution shares are set: clauses not yet
// satisfied, with their already false literals removed.
const residualOf = (clauses: Clause[], facts: Values, budget: Budget): Clause[] =>
  clauses.flatMap((clause) => {
    spend(budget);
    if (clause.some((literal) => literalValue(literal, facts) === true)) return [];
    return [clause.filter((literal) => literalValue(literal, facts) === undefined)];
  });

const solveGroup = (predicateIds: string[], budget: Budget) => (group: Clause[]) => {
  const used = new Set(group.flatMap((clause) => clause.map((literal) => literal.predicate)));
  return firstOfComponent(
    predicateIds.filter((id) => used.has(id)),
    group,
    budget,
  );
};

// The first assignment in plain enumeration order (ids in the given order, false before true).
// Facts every solution shares are set first; what remains splits into groups that share no
// predicate, and the first solution of the whole is the first solution of each group side by side.
export const firstSatisfying = (
  predicateIds: string[],
  clauses: Clause[],
  maxSteps: number,
): Assignment | null => {
  assertSearchable(predicateIds);
  const budget = { remaining: maxSteps, limit: maxSteps };
  const trail: Trail = { values: new Map(), order: [] };
  if (!propagate(problemOf(clauses), trail, clauses, budget)) return null;
  const facts = trail.values;
  const solved = componentsOf(residualOf(clauses, facts, budget)).map(
    solveGroup(predicateIds, budget),
  );
  if (solved.some((values) => values === null)) return null;
  const merged = new Map(
    [facts, ...solved].flatMap((values) => [...(values ?? new Map()).entries()]),
  );
  return Object.fromEntries(predicateIds.map((id) => [id, merged.get(id) === true]));
};
