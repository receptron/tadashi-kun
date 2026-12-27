import { splitArticleLines, splitArticles, type Article } from "./articles.js";

export type SourceStatus = "unknown" | "unchanged" | "changed";

// Bump only when an old digest would wrongly read as "changed": a bump makes every saved digest
// "unknown", and then an edit to the text goes unnoticed. Reading more texts as changed is safe.
const DIGEST_PREFIX = "articles-cyrb53-v2:";
const SEED_HIGH = 0xdeadbeef;
const SEED_LOW = 0x41c6ce57;
const MULTIPLIER_A = 2654435761;
const MULTIPLIER_B = 1597334677;
const MULTIPLIER_C = 2246822507;
const MULTIPLIER_D = 3266489909;
const HIGH_LANE_MASK = 0x1fffff;
const TWO_TO_32 = 0x100000000;
const HEX_RADIX = 16;

// cyrb53, a 53-bit string hash: it notices edits; it is not meant to resist deliberate collisions.
type Lanes = { h1: number; h2: number };

// Walked one code point at a time, so no array of a whole Word part's code points is built.
const mix = (lanes: Lanes, text: string): void => {
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    lanes.h1 = Math.imul(lanes.h1 ^ code, MULTIPLIER_A);
    lanes.h2 = Math.imul(lanes.h2 ^ code, MULTIPLIER_B);
  }
};

const finish = ({ h1, h2 }: Lanes): number => {
  const low = Math.imul(h1 ^ (h1 >>> 16), MULTIPLIER_C) ^ Math.imul(h2 ^ (h2 >>> 13), MULTIPLIER_D);
  const high =
    Math.imul(h2 ^ (h2 >>> 16), MULTIPLIER_C) ^ Math.imul(low ^ (low >>> 13), MULTIPLIER_D);
  return TWO_TO_32 * (high & HIGH_LANE_MASK) + (low >>> 0);
};

const cyrb53 = (text: string): number => {
  const lanes = { h1: SEED_HIGH, h2: SEED_LOW };
  mix(lanes, text);
  return finish(lanes);
};

export const shortDigest = (text: string): string => cyrb53(text).toString(HEX_RADIX);

const LAYOUT_PREFIX = "layout-cyrb53-v1:";
const PART_SEPARATOR = ";";

// Only the label and text are digested, so how a heading is read never marks a document as changed.
const digestedLines = (text: string): { label: string; text: string }[] =>
  splitArticleLines(text).map((article) => ({ label: article.label, text: article.text }));

const textDigest = (text: string): string =>
  `${DIGEST_PREFIX}${cyrb53(JSON.stringify(digestedLines(text))).toString(HEX_RADIX)}`;

// A document read with its layout gets a second part, so a box moved without changing the text
// still reads as a change.
export const sourceDigest = (text: string, layout: string | null = null): string =>
  layout === null
    ? textDigest(text)
    : [textDigest(text), `${LAYOUT_PREFIX}${cyrb53(layout).toString(HEX_RADIX)}`].join(
        PART_SEPARATOR,
      );

// A digest saved before layouts were kept says nothing about where boxes sat, so then only the
// text parts are compared, as before.
export const sameSource = (savedDigest: string | undefined, currentDigest: string): boolean => {
  if (savedDigest === undefined) return false;
  const [savedText, savedLayout] = savedDigest.split(PART_SEPARATOR);
  const [currentText, currentLayout] = currentDigest.split(PART_SEPARATOR);
  if (savedText !== currentText) return false;
  return savedLayout === undefined || currentLayout === undefined || savedLayout === currentLayout;
};

// A fingerprint made the way this version makes them; an older kind cannot be compared at all.
export const isRecognizedDigest = (digest: string | undefined): digest is string =>
  digest?.startsWith(DIGEST_PREFIX) === true;

export const compareSource = (
  savedDigest: string | undefined,
  currentText: string | null,
  currentLayout: string | null = null,
): SourceStatus => {
  if (!isRecognizedDigest(savedDigest) || currentText === null) return "unknown";
  return sameSource(savedDigest, sourceDigest(currentText, currentLayout))
    ? "unchanged"
    : "changed";
};

export const STALE_ANSWERS_MESSAGE =
  "保存済みの答えは、前の文章についてのものです。質問からやり直すには ask か check を実行してください";

export const hasStaleAnswers = (
  saved: { sourceDigest?: string | undefined; answers: readonly unknown[] },
  currentText: string | null,
  currentLayout: string | null = null,
): boolean =>
  saved.answers.length > 0 &&
  compareSource(saved.sourceDigest, currentText, currentLayout) === "changed";

// The lines a saved reading came from: only a text read now and unchanged since can say which.
export const articlesReadFrom = (
  savedDigest: string | undefined,
  currentText: string | null,
  currentLayout: string | null = null,
): Article[] =>
  currentText !== null && compareSource(savedDigest, currentText, currentLayout) === "unchanged"
    ? splitArticles(currentText)
    : [];
