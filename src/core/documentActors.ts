import type { Token } from "./detect.js";

// Endings of words that name someone who acts: 申請者, 部長, 総務部, 経理課, 社員, 当社.
export const ACTOR_SUFFIX = /(者|長|部|課|員|社)$/;

// A listed word inside a longer one names someone else: 社員 in 正社員 or 会社員, 会社 in 会社員.
const KANJI = "[一-鿿々]";

const standsAlone = (text: string, noun: string): boolean =>
  new RegExp(`(?<!${KANJI})${noun}(?!${KANJI})`).test(text);

export const listedActorsIn = (text: string, nouns: readonly string[]): string[] =>
  nouns.filter((noun) => standsAlone(text, noun));

const TOPIC_PARTICLES = new Set(["は", "が"]);
const COMPOUND_PARTS = new Set(["名詞", "接頭詞"]);

type Run = { parts: string[]; found: string[] };

const step = (run: Run, token: Token): Run => {
  if (COMPOUND_PARTS.has(token.pos))
    return { parts: [...run.parts, token.surface], found: run.found };
  const marked = token.pos === "助詞" && TOPIC_PARTICLES.has(token.surface) && run.parts.length > 0;
  return { parts: [], found: marked ? [...run.found, run.parts.join("")] : run.found };
};

const byCountThenFirstSeen = (words: string[]): string[] => {
  const counts = words.reduce(
    (total, word) => total.set(word, (total.get(word) ?? 0) + 1),
    new Map<string, number>(),
  );
  return [...counts.keys()].sort(
    (left, right) => (counts.get(right) ?? 0) - (counts.get(left) ?? 0),
  );
};

// Who the text itself says acts: a noun phrase marked by は or が that ends like an actor's name,
// most often named first, so 正社員 or 利用者 is offered even when no list knows it.
export const documentSubjects = (sentences: readonly Token[][]): string[] =>
  byCountThenFirstSeen(
    sentences
      .flatMap((tokens) => tokens.reduce(step, { parts: [], found: [] }).found)
      .filter((phrase) => ACTOR_SUFFIX.test(phrase)),
  );
