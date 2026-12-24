import type { Formalization, Literal } from "./schema.js";

const unknownPredicates = (formalization: Formalization, literals: Literal[]): string[] => {
  const known = new Set(formalization.predicates.map((predicate) => predicate.id));
  return [...new Set(literals.map((literal) => literal.predicate))].filter((id) => !known.has(id));
};

const contradicting = (literals: Literal[]): boolean =>
  literals.some((literal) =>
    literals.some(
      (other) => other.predicate === literal.predicate && other.negated !== literal.negated,
    ),
  );

// Shared by a fresh reply and a saved translation, so neither can reach the solver with a formula
// the other would refuse. A contradictory situation is left to the check, which reports it.
export const formulaProblem = (
  formalization: Formalization,
  premise: Literal[],
  expected: Literal[],
): string | null => {
  if (premise.length === 0) return "場面の条件が一つも式になっていません";
  const unknown = unknownPredicates(formalization, [...premise, ...expected]);
  if (unknown.length > 0) return `述語の一覧にない名前を使っています: ${unknown.join("・")}`;
  if (contradicting(expected)) return "結果どうしが食い違っています";
  return null;
};
