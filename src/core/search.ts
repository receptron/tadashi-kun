import type { Literal } from "./schema.js";

export type Assignment = Record<string, boolean>;

// A clause holds when at least one of its literals holds.
export type Clause = Literal[];

type Value = boolean | undefined;
type ClauseState = "satisfied" | "open" | "falsified" | { unit: Literal };

const literalValue = (literal: Literal, assignment: Assignment): Value =>
  literal.predicate in assignment ? assignment[literal.predicate] !== literal.negated : undefined;

const clauseState = (clause: Clause, assignment: Assignment): ClauseState => {
  const values = clause.map((literal) => literalValue(literal, assignment));
  if (values.includes(true)) return "satisfied";
  const open = clause.filter((__, index) => values[index] === undefined);
  if (open.length === 0) return "falsified";
  return open.length === 1 ? { unit: open[0] } : "open";
};

// Unit propagation on a scratch copy: false means no extension of `assignment` satisfies them all.
const canExtend = (clauses: Clause[], assignment: Assignment): boolean => {
  const forced: Assignment = { ...assignment };
  const propagate = (): boolean => {
    const states = clauses.map((clause) => clauseState(clause, forced));
    if (states.includes("falsified")) return false;
    const unit = states.find((state) => typeof state === "object");
    if (unit === undefined || typeof unit !== "object") return true;
    forced[unit.unit.predicate] = !unit.unit.negated;
    return propagate();
  };
  return propagate();
};

// Visits assignments in the order plain enumeration would (ids in the given order, false first)
// and drops only branches with no satisfying extension, so the first assignment found is the same.
export const firstSatisfying = (
  predicateIds: string[],
  clauses: Clause[],
  maxSteps: number,
): Assignment | null => {
  const budget = { remaining: maxSteps };
  const search = (index: number, partial: Assignment): Assignment | null => {
    budget.remaining -= 1;
    if (budget.remaining < 0)
      throw new Error(
        `組み合わせが多すぎて、上限 ${maxSteps} 手のうちに調べ終わりませんでした。文書を分けて検査してください`,
      );
    if (!canExtend(clauses, partial)) return null;
    if (index === predicateIds.length) return partial;
    const id = predicateIds[index];
    return (
      search(index + 1, { ...partial, [id]: false }) ??
      search(index + 1, { ...partial, [id]: true })
    );
  };
  return search(0, {});
};
