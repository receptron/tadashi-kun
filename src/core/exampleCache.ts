import { z } from "zod";
import type { ExampleFormula, ExampleSource } from "./examples.js";
import { literalSchema, type Formalization, type Literal } from "./schema.js";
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

// Any change to the entity or the predicates (a rename, a new label, one more or one fewer) drops
// every saved translation: a new predicate may fit a phrase better than the one chosen before.
export const vocabularyDigest = (formalization: Formalization): string =>
  `${VOCABULARY_PREFIX}${shortDigest(
    JSON.stringify([
      formalization.entity,
      [...formalization.predicates].sort(byId).map((predicate) => [predicate.id, predicate.label]),
    ]),
  )}`;

export const exampleTextDigest = (source: ExampleSource): string =>
  `${TEXT_PREFIX}${shortDigest(JSON.stringify([source.premise, source.expected]))}`;

const usable = (
  formalization: Formalization,
  source: ExampleSource,
  entry: CacheEntry,
): boolean => {
  const known = new Set(formalization.predicates.map((predicate) => predicate.id));
  const literals: Literal[] = [...entry.premise, ...entry.expected];
  return (
    entry.premise.length > 0 &&
    entry.expected.length === source.expected.length &&
    literals.every((literal) => known.has(literal.predicate))
  );
};

// The saved formula for an example, or null when there is none for this text under this vocabulary.
export const cachedFormula = (
  cache: ExampleCache | undefined,
  formalization: Formalization,
  source: ExampleSource,
): ExampleFormula | null => {
  if (cache === undefined || cache.vocabularyDigest !== vocabularyDigest(formalization))
    return null;
  const digest = exampleTextDigest(source);
  const entry = cache.entries.find((saved) => saved.textDigest === digest);
  if (entry === undefined || !usable(formalization, source, entry)) return null;
  return { premise: entry.premise, expected: entry.expected };
};

export type Translated = { source: ExampleSource; formula: ExampleFormula };

// Keeps what was saved for other examples while the vocabulary is the same; a new translation of
// the same text replaces the old one.
export const rememberTranslations = (
  cache: ExampleCache | undefined,
  formalization: Formalization,
  translated: Translated[],
): ExampleCache => {
  const digest = vocabularyDigest(formalization);
  const kept = cache !== undefined && cache.vocabularyDigest === digest ? cache.entries : [];
  const fresh = translated.map(({ source, formula }) => ({
    textDigest: exampleTextDigest(source),
    premise: formula.premise,
    expected: formula.expected,
  }));
  const replaced = new Set(fresh.map((entry) => entry.textDigest));
  const unique = fresh.filter((entry, index) =>
    fresh.slice(index + 1).every((later) => later.textDigest !== entry.textDigest),
  );
  return {
    version: 1,
    vocabularyDigest: digest,
    entries: [...kept.filter((entry) => !replaced.has(entry.textDigest)), ...unique],
  };
};
