import { comparisonFormula } from "./explain.js";
import { comparisonProblems, comparisonsOf, quantitiesOf, quantityKey } from "./quantities.js";
import type { QuantityComparison } from "./quantityIntervals.js";
import type { Formalization, Predicate, Quantity } from "./schema.js";
import { findDuplicates } from "./validate.js";

// What a reading declared beside the formulas it was sent.
export type DeclaredWords = {
  predicates: readonly Predicate[];
  quantities?: readonly Quantity[] | undefined;
};

const sameQuantity = (one: Quantity, other: Quantity): boolean =>
  one.id === other.id && one.label === other.label && one.unit === other.unit;

// A declared quantity identical to a sent one is the sent one, used again.
export const newQuantities = (
  formalization: Pick<Formalization, "quantities">,
  declared: readonly Quantity[] = [],
): Quantity[] => {
  const sent = quantitiesOf(formalization);
  return declared.filter((quantity) => !sent.some((each) => sameQuantity(each, quantity)));
};

// The formulas with the declared quantities added; with none added, the formulas as they are.
export const withDeclaredQuantities = (
  formalization: Formalization,
  declared: readonly Quantity[] = [],
): Formalization => {
  const added = newQuantities(formalization, declared);
  return added.length === 0
    ? formalization
    : { ...formalization, quantities: [...quantitiesOf(formalization), ...added] };
};

// The formulas and the reading as one vocabulary: what is checked, searched and shown together.
export const permissionVocabulary = (
  formalization: Formalization,
  words: DeclaredWords,
): Formalization => ({
  ...withDeclaredQuantities(formalization, words.quantities ?? []),
  predicates: [...formalization.predicates, ...words.predicates],
});

const sameComparison = (one: QuantityComparison, other: QuantityComparison): boolean =>
  one.quantity === other.quantity && one.operator === other.operator && one.value === other.value;

// Two names for one comparison would be two properties the reading could use for one thing.
const repeatedComparisons = (vocabulary: Formalization, declared: readonly Predicate[]) => {
  const all = comparisonsOf(vocabulary);
  const own = new Set(declared.map((predicate) => predicate.id));
  return all.flatMap((comparison, index) => {
    const earlier = all.slice(0, index).find((other) => sameComparison(other, comparison));
    return own.has(comparison.predicate) && earlier !== undefined
      ? [
          `述語 ${earlier.predicate} と ${comparison.predicate} は、同じ比較「${comparisonFormula(vocabulary, comparison)}」です。同じ性質なら一つの名前にまとめてください`,
        ]
      : [];
  });
};

const quantityNameProblems = (formalization: Formalization, words: DeclaredWords): string[] => {
  const sent = quantitiesOf(formalization);
  const declared = words.quantities ?? [];
  const merged = quantitiesOf(permissionVocabulary(formalization, words));
  const added = new Set(newQuantities(formalization, declared).map(quantityKey));
  const predicateIds = new Set(
    [...formalization.predicates, ...words.predicates].map((predicate) => predicate.id),
  );
  return [
    ...declared
      .filter((quantity) => sent.some((each) => each.id === quantity.id))
      .filter((quantity) => !sent.some((each) => sameQuantity(each, quantity)))
      .map((quantity) => `量 ${quantity.id} は、送った量と同じ名前ですが、説明か単位が違います`),
    ...findDuplicates(declared.map((quantity) => quantity.id)).map(
      (id) => `量 ${id} が二つあります`,
    ),
    ...findDuplicates(merged.map(quantityKey))
      .filter((key) => added.has(key))
      .flatMap((key) => merged.filter((quantity) => quantityKey(quantity) === key).slice(0, 1))
      .map(
        (quantity) =>
          `量「${quantity.label}」（単位「${quantity.unit}」）が二つの名前に付いています。同じ量なら一つの名前にまとめてください`,
      ),
    ...declared
      .filter((quantity) => predicateIds.has(quantity.id))
      .map((quantity) => `量 ${quantity.id} は、述語と同じ名前です`),
  ];
};

// Checked for a reading only: the formulas' own quantities and comparisons were checked when made.
export const declaredComparisonProblems = (
  formalization: Formalization,
  words: DeclaredWords,
): string[] => {
  const vocabulary = permissionVocabulary(formalization, words);
  const known = new Set(quantitiesOf(vocabulary).map((quantity) => quantity.id));
  const declared = comparisonsOf({ predicates: [...words.predicates] });
  return [
    ...quantityNameProblems(formalization, words),
    ...declared
      .filter((comparison) => !known.has(comparison.quantity))
      .map(
        (comparison) =>
          `述語 ${comparison.predicate} の比較が、どこにもない量 ${comparison.quantity} を使っています`,
      ),
    ...comparisonProblems(declared),
    ...repeatedComparisons(vocabulary, words.predicates),
  ];
};
