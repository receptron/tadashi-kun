import {
  COMPARISON_OPERATORS,
  isComparableValue,
  type QuantityComparison,
} from "./quantityIntervals.js";
import type { Formalization, Predicate, Quantity } from "./schema.js";

type Vocabulary = Pick<Formalization, "predicates">;

// Field by field, so an extra key in a hand-made object cannot move the comparison to another
// predicate, and a getter is read once.
const comparisonFor = (
  predicateId: string,
  { quantity, operator, value }: Omit<QuantityComparison, "predicate">,
): QuantityComparison => ({ predicate: predicateId, quantity, operator, value });

export const copiedComparison = (comparison: QuantityComparison): QuantityComparison =>
  comparisonFor(comparison.predicate, comparison);

export const comparisonOf = (predicate: Predicate): QuantityComparison | null => {
  const { comparison } = predicate;
  return comparison === undefined ? null : comparisonFor(predicate.id, comparison);
};

// Every predicate that compares a quantity with a constant, in the order they are declared.
export const comparisonsOf = (formalization: Vocabulary): QuantityComparison[] =>
  formalization.predicates.flatMap((predicate) => comparisonOf(predicate) ?? []);

export const comparisonTable = (
  comparisons: readonly QuantityComparison[],
): Map<string, QuantityComparison> =>
  new Map(comparisons.map((comparison) => [comparison.predicate, comparison]));

// Only the comparisons a search looks at: the rest cannot constrain the predicates it uses.
export const comparisonsAmong = (
  comparisons: readonly QuantityComparison[],
  predicateIds: readonly string[],
): QuantityComparison[] => {
  const used = new Set(predicateIds);
  return comparisons.filter((comparison) => used.has(comparison.predicate));
};

// Whether a formula handed to a later request carries quantities or comparisons with it.
export const carriesQuantities = (formalization: Formalization): boolean =>
  comparisonsOf(formalization).length > 0 || quantitiesOf(formalization).length > 0;

export const quantitiesOf = (formalization: Pick<Formalization, "quantities">): Quantity[] =>
  formalization.quantities ?? [];

// What tells two quantities apart: two ids with one name and unit would be one quantity read twice.
export const quantityKey = (quantity: Quantity): string =>
  JSON.stringify([quantity.label.trim(), quantity.unit.trim()]);

// The validated-input contract of the interval rule, for comparisons handed over directly.
export const comparisonProblems = (comparisons: readonly QuantityComparison[]): string[] => {
  const seen = new Set<string>();
  return comparisons.flatMap((comparison) => {
    const repeated = seen.has(comparison.predicate);
    seen.add(comparison.predicate);
    return [
      ...(COMPARISON_OPERATORS.includes(comparison.operator)
        ? []
        : [`述語「${comparison.predicate}」の比べ方「${comparison.operator}」は使えません`]),
      ...(isComparableValue(comparison.value)
        ? []
        : [`述語「${comparison.predicate}」の比べる値が、正確に扱える範囲の整数ではありません`]),
      ...(repeated ? [`述語「${comparison.predicate}」に比較が二つあります`] : []),
    ];
  });
};

// The quantities some kept predicate compares; absent stays absent, as for a formalization saved
// before quantities existed.
export const quantitiesFor = (
  saved: Pick<Formalization, "quantities">,
  predicates: readonly Predicate[],
): Pick<Formalization, "quantities"> => {
  if (saved.quantities === undefined) return {};
  const compared = new Set(
    predicates.flatMap((predicate) => comparisonOf(predicate)?.quantity ?? []),
  );
  return { quantities: saved.quantities.filter((quantity) => compared.has(quantity.id)) };
};
