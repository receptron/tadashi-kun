import { z } from "zod";
import { formulaProblem } from "./exampleFormulaCheck.js";
import type { ExampleFormula, ExampleSource } from "./examples.js";
import { quantitiesOf } from "./quantities.js";
import { literalSchema, type Formalization, type Literal, type Predicate } from "./schema.js";
import { shortDigest } from "./sourceChange.js";

const VOCABULARY_PREFIX = "examples-vocabulary-v1:";
const TEXT_PREFIX = "example-text-v1:";

export const exampleCacheSchema = z.object({
  version: z.literal(1),
  vocabularyDigest: z
    .string()
    .describe("式に直したときの対象と述語の一覧の指紋。一覧が変わったら覚えた式は使わない"),
  entries: z.array(
    z.object({
      textDigest: z.string().describe("例の文（場面と結果）の指紋。行番号は入れない"),
      premise: z.array(literalSchema),
      expected: z.array(literalSchema),
    }),
  ),
});

export type ExampleCache = z.infer<typeof exampleCacheSchema>;
type CacheEntry = ExampleCache["entries"][number];

const byId = (left: { id: string }, right: { id: string }): number =>
  left.id < right.id ? -1 : left.id > right.id ? 1 : 0;

// A comparison and its quantity's name and unit are part of what a predicate says, so a new
// threshold under the same label drops the translations too; a plain predicate keeps its old key.
const predicateKey = (formalization: Formalization, predicate: Predicate): unknown[] => {
  const { comparison } = predicate;
  if (comparison === undefined) return [predicate.id, predicate.label];
  const quantity = quantitiesOf(formalization).find((q) => q.id === comparison.quantity);
  return [
    predicate.id,
    predicate.label,
    [comparison.quantity, comparison.operator, comparison.value, quantity?.label, quantity?.unit],
  ];
};

// Any change to the entity or the predicates (a rename, a new label, one more or one fewer) drops
// every saved translation: a new predicate may fit a phrase better than the one chosen before.
export const vocabularyDigest = (formalization: Formalization): string =>
  `${VOCABULARY_PREFIX}${shortDigest(
    JSON.stringify([
      formalization.entity,
      [...formalization.predicates]
        .sort(byId)
        .map((predicate) => predicateKey(formalization, predicate)),
    ]),
  )}`;

export const exampleTextDigest = (source: ExampleSource): string =>
  `${TEXT_PREFIX}${shortDigest(JSON.stringify([source.premise, source.expected]))}`;

const usable = (formalization: Formalization, source: ExampleSource, entry: CacheEntry): boolean =>
  entry.expected.length === source.expected.length &&
  formulaProblem(formalization, entry.premise, entry.expected) === null;

// The saved formula for an example, or null when there is none for this text under this vocabulary.
export const cachedFormula = (
  cache: ExampleCache | undefined,
  formalization: Formalization,
  source: ExampleSource,
): ExampleFormula | null => {
  if (cache === undefined || cache.vocabularyDigest !== vocabularyDigest(formalization))
    return null;
  const digest = exampleTextDigest(source);
  const matches = cache.entries.filter((saved) => saved.textDigest === digest);
  const [entry] = matches;
  if (matches.length !== 1 || entry === undefined || !usable(formalization, source, entry))
    return null;
  return { premise: entry.premise, expected: entry.expected };
};

export type Translated = { source: ExampleSource; formula: ExampleFormula };

const literalText = (literal: Literal): string =>
  `${literal.negated ? "¬" : ""}${literal.predicate}`;

// The situation is a conjunction, so its order and repeats do not change what it says.
const formulaText = (formula: ExampleFormula): string =>
  JSON.stringify([
    [...new Set(formula.premise.map(literalText))].sort(),
    formula.expected.map(literalText),
  ]);

type FreshGroup = { entry: CacheEntry; text: string; conflict: boolean };

// One group per text: the last formula given, and whether any two formulas for it disagreed.
const freshEntries = (translated: Translated[]): Map<string, FreshGroup> =>
  translated.reduce((groups, { source, formula }) => {
    const textDigest = exampleTextDigest(source);
    const text = formulaText(formula);
    const earlier = groups.get(textDigest);
    const entry = { textDigest, premise: formula.premise, expected: formula.expected };
    const conflict = earlier !== undefined && (earlier.conflict || earlier.text !== text);
    return groups.set(textDigest, { entry, text, conflict });
  }, new Map<string, FreshGroup>());

// Keeps what was saved for other examples while the vocabulary is the same; a new translation of
// the same text replaces the old one, and texts given two different formulas at once are not saved.
export const rememberTranslations = (
  cache: ExampleCache | undefined,
  formalization: Formalization,
  translated: Translated[],
): ExampleCache => {
  const digest = vocabularyDigest(formalization);
  const kept = cache !== undefined && cache.vocabularyDigest === digest ? cache.entries : [];
  const fresh = freshEntries(translated);
  const replaced = new Set(fresh.keys());
  const agreed = [...fresh.values()].flatMap((group) => (group.conflict ? [] : [group.entry]));
  return {
    version: 1,
    vocabularyDigest: digest,
    entries: [...kept.filter((entry) => !replaced.has(entry.textDigest)), ...agreed],
  };
};
