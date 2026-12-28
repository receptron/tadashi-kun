import { comparisonFormula } from "./explain.js";
import { comparisonProblems, comparisonsOf, quantitiesOf, quantityKey } from "./quantities.js";
import type { QuantityComparison } from "./quantityIntervals.js";
import type { Formalization, Predicate, Quantity } from "./schema.js";
import { insideAnyOf, occurrences, quantitiesNamedIn } from "./labelSpans.js";
import { squeezed } from "./sentDescriptions.js";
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

const declaredComparisonIds = (declared: readonly Predicate[]): Set<string> =>
  new Set(
    declared
      .filter((predicate) => predicate.comparison !== undefined)
      .map((predicate) => predicate.id),
  );

const tupleOf = ({ quantity, operator, value }: QuantityComparison): string =>
  JSON.stringify([quantity, operator, value]);

// Two names for one comparison would be two properties the reading could use for one thing.
const repeatedComparisons = (vocabulary: Formalization, declared: readonly Predicate[]) => {
  const own = declaredComparisonIds(declared);
  if (own.size === 0) return [];
  const firstByTuple = new Map<string, string>();
  return comparisonsOf(vocabulary).flatMap((comparison) => {
    const earlier = firstByTuple.get(tupleOf(comparison));
    if (earlier === undefined) firstByTuple.set(tupleOf(comparison), comparison.predicate);
    return own.has(comparison.predicate) && earlier !== undefined
      ? [
          `述語 ${earlier} と ${comparison.predicate} は、同じ比較「${comparisonFormula(vocabulary, comparison)}」です。同じ性質なら一つの名前にまとめてください`,
        ]
      : [];
  });
};

type Formula = { predicate: string; formula: string };

// A copy that lies inside the comparison's own formula (点数≥5 in 点数≥50) is that formula, not a copy.
const copiesOf = (label: string, own: Formula | undefined): ((other: Formula) => boolean) => {
  const text = squeezed(label);
  const ownSpans = own === undefined ? [] : occurrences(text, squeezed(own.formula));
  const insideOwn = insideAnyOf(ownSpans, text.length);
  return (other) => occurrences(text, squeezed(other.formula)).some((span) => !insideOwn(span));
};

// The model tells comparisons apart by their descriptions, so a new comparison described with
// another comparison's formula would read as that other comparison.
const borrowedFormulas = (vocabulary: Formalization, declared: readonly Predicate[]) => {
  const own = declaredComparisonIds(declared);
  if (own.size === 0) return [];
  const formulas = comparisonsOf(vocabulary).map((comparison) => ({
    predicate: comparison.predicate,
    formula: comparisonFormula(vocabulary, comparison).trim(),
  }));
  return declared
    .filter((predicate) => own.has(predicate.id))
    .flatMap((predicate) => {
      const label = predicate.label.trim();
      const copies = copiesOf(
        label,
        formulas.find((each) => each.predicate === predicate.id),
      );
      const other = formulas.find((each) => each.predicate !== predicate.id && copies(each));
      return other === undefined
        ? []
        : [
            `述語 ${predicate.id} の説明「${label}」に、述語 ${other.predicate} の比較の式「${other.formula}」が入っています。比較の説明には、その比較のことだけを書いてください`,
          ];
    });
};

// A description naming some quantity but not the one compared would be read as that other quantity.
// Matched as written: a paraphrase of a quantity's name is not seen.
const otherQuantityNamed = (vocabulary: Formalization, declared: readonly Predicate[]) => {
  const quantities = quantitiesOf(vocabulary).filter(({ label }) => label.trim().length > 0);
  return comparisonsOf({ predicates: [...declared] }).flatMap((comparison) => {
    const label = declared.find(({ id }) => id === comparison.predicate)?.label.trim() ?? "";
    const named = quantitiesNamedIn(label, quantities);
    if (named.size === 0 || named.has(comparison.quantity)) return [];
    const shown = quantities
      .filter(({ id }) => named.has(id))
      .map(({ label: name }) => name.trim());
    return [
      `述語 ${comparison.predicate} の説明「${label}」は量「${shown.join("」「")}」に触れていますが、比べる量は ${comparison.quantity} です。比較の説明には、比べる量の名前を書いてください`,
    ];
  });
};

const quantityNameProblems = (formalization: Formalization, words: DeclaredWords): string[] => {
  const sent = quantitiesOf(formalization);
  const declared = words.quantities ?? [];
  const merged = quantitiesOf(permissionVocabulary(formalization, words));
  const addedQuantities = newQuantities(formalization, declared);
  const added = new Set(addedQuantities.map(quantityKey));
  const predicateIds = new Set(
    [...formalization.predicates, ...words.predicates].map((predicate) => predicate.id),
  );
  const sentIds = new Set(sent.map((quantity) => quantity.id));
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
    // A sent quantity repeated as it was is the sent one, so it is judged as sent, below.
    ...addedQuantities
      .filter((quantity) => predicateIds.has(quantity.id))
      .map((quantity) => `量 ${quantity.id} は、述語と同じ名前です`),
    // Plain properties sharing a sent quantity's name were accepted before comparisons, and still are.
    ...words.predicates
      .filter((predicate) => predicate.comparison !== undefined && sentIds.has(predicate.id))
      .map((predicate) => `量 ${predicate.id} は、述語と同じ名前です`),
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
    ...borrowedFormulas(vocabulary, words.predicates),
    ...otherQuantityNamed(vocabulary, words.predicates),
  ];
};
