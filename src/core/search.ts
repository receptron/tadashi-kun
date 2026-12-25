import type { Literal } from "./schema.js";

// Thrown when a search stops at one of its own limits, so a caller can tell it from a defect.
export class SearchLimit extends Error {}

export const SPLIT_ADVICE =
  "条文を減らした文章か、いくつかに分けた文章を、それぞれ別の名前（.txt などの前の部分を変えた名前）のファイルに保存して、check で調べてください（分けて調べると、分けた部分どうしにまたがる矛盾は見つけられません）";

export type Assignment = Record<string, boolean>;

// A clause holds when at least one of its literals holds.
export type Clause = Literal[];

type Values = Map<string, boolean>;
type Problem = { clauses: Clause[]; occurrences: Map<string, Clause[]> };
type Budget = { remaining: number; limit: number };
type ClauseState = "satisfied" | "falsified" | "open" | Literal;

// Each pending decision holds two stack frames, so this bounds the recursion depth.
export const MAX_SEARCH_PREDICATES = 1000;

const literalValue = (literal: Literal, values: Values): boolean | undefined => {
  const value = values.get(literal.predicate);
  return value === undefined ? undefined : value !== literal.negated;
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

// One step is one literal looked at or one value copied, so the limit bounds the time of a call
// however wide the clauses are.
const spend = (budget: Budget, cost: number): void => {
  budget.remaining -= cost;
  if (budget.remaining < 0)
    throw new SearchLimit(
      `検査を終えられませんでした（組み合わせが多く、上限 ${budget.limit} 手のうちに調べ終わりませんでした）。${SPLIT_ADVICE}`,
    );
};

const clauseState = (clause: Clause, values: Values, budget: Budget): ClauseState => {
  spend(budget, clause.length);
  if (clause.some((literal) => literalValue(literal, values) === true)) return "satisfied";
  const open = clause.filter((literal) => literalValue(literal, values) === undefined);
  if (open.length === 0) return "falsified";
  return open.length === 1 ? open[0] : "open";
};

const openLiteral = (
  clause: Clause | undefined,
  values: Values,
  budget: Budget,
): Literal | undefined => {
  if (clause === undefined) return undefined;
  spend(budget, clause.length);
  return clause.find((literal) => literalValue(literal, values) === undefined);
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
    const state = clauseState(clause, trail.values, budget);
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
    if (clauseState(problem.clauses[index], values, budget) === "open") return index;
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
    const literal = openLiteral(problem.clauses[index], trail.values, budget);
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

// V8 and JavaScriptCore both word a stack overflow this way; any other RangeError is a defect.
const isStackOverflow = (error: unknown): boolean =>
  error instanceof RangeError && /call stack/i.test(error.message);

export const assertSearchable = (predicateIds: string[]): void => {
  if (predicateIds.length > MAX_SEARCH_PREDICATES)
    throw new SearchLimit(
      `述語が ${predicateIds.length} 個あり、扱える上限 ${MAX_SEARCH_PREDICATES} 個を超えています。${SPLIT_ADVICE}`,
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

type Group = { ids: string[]; clauses: Clause[] };

const unite = (clauses: Clause[]): Map<string, string> => {
  const parents = new Map<string, string>();
  clauses.forEach((clause) =>
    clause.forEach((literal) =>
      parents.set(findRoot(parents, literal.predicate), findRoot(parents, clause[0].predicate)),
    ),
  );
  return parents;
};

// Groups clauses that are linked through shared predicates; groups never constrain each other.
// Each group keeps its ids in the given order. Linear in the input, so it is not metered.
const groupsOf = (predicateIds: string[], clauses: Clause[]): Group[] => {
  const parents = unite(clauses);
  const groups = new Map<string, Group>();
  clauses.forEach((clause) => {
    const key = findRoot(parents, clause[0].predicate);
    const group = groups.get(key) ?? { ids: [], clauses: [] };
    groups.set(key, group);
    group.clauses.push(clause);
  });
  predicateIds.forEach((id) => groups.get(findRoot(parents, id))?.ids.push(id));
  return [...groups.values()];
};

// What is left to decide once the facts every solution shares are set: clauses not yet
// satisfied, with their already false literals removed.
const residualOf = (clauses: Clause[], facts: Values, budget: Budget): Clause[] =>
  clauses.flatMap((clause) => {
    spend(budget, clause.length);
    if (clause.some((literal) => literalValue(literal, facts) === true)) return [];
    return [clause.filter((literal) => literalValue(literal, facts) === undefined)];
  });

// Smaller groups first, so a contradiction in a small group is found before a large group can
// use up the limit; the merged result does not depend on the order.
const solveGroups = (groups: Group[], budget: Budget): Values[] | null => {
  const solved: Values[] = [];
  const allSolved = [...groups]
    .sort((left, right) => left.clauses.length - right.clauses.length)
    .every((group) => {
      const values = firstOfComponent(group.ids, group.clauses, budget);
      if (values !== null) solved.push(values);
      return values !== null;
    });
  return allSolved ? solved : null;
};

const firstWithin = (
  predicateIds: string[],
  clauses: Clause[],
  budget: Budget,
): Assignment | null => {
  const trail: Trail = { values: new Map(), order: [] };
  if (!propagate(problemOf(clauses), trail, clauses, budget)) return null;
  const facts = trail.values;
  const solved = solveGroups(groupsOf(predicateIds, residualOf(clauses, facts, budget)), budget);
  if (solved === null) return null;
  const merged = new Map([facts, ...solved].flatMap((values) => [...values.entries()]));
  return Object.fromEntries(predicateIds.map((id) => [id, merged.get(id) === true]));
};

// The first assignment in plain enumeration order (ids in the given order, false before true).
// Facts every solution shares are set first; what remains splits into groups that share no
// predicate, and the first solution of the whole is the first solution of each group side by side.
// The search recurses per decision, so a stack smaller than Node's default can run out first.
export const firstSatisfying = (
  predicateIds: string[],
  clauses: Clause[],
  maxSteps: number,
): Assignment | null => {
  assertSearchable(predicateIds);
  try {
    return firstWithin(predicateIds, clauses, { remaining: maxSteps, limit: maxSteps });
  } catch (error) {
    if (!isStackOverflow(error)) throw error;
    throw new SearchLimit(
      `検査を終えられませんでした（決めることが多く、探索が深くなりすぎました）。${SPLIT_ADVICE}`,
      { cause: error },
    );
  }
};
