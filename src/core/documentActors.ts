import type { Token } from "./detect.js";

// Endings of words that name someone who acts: 申請者, 部長, 総務部, 経理課, 社員, 当社.
export const ACTOR_SUFFIX = /(者|長|部|課|員|社)$/;

// A listed word is offered as the whole kanji word it ends: 正社員 rather than 社員, 所属上長
// rather than 上長. A word it only begins (会社 in 会社員) names someone else. 等 is a list mark.
const KANJI = "[一-鿿々]";
const NOT_A_LIST_MARK = "(?!等)";

const wholeWords = (text: string, noun: string): string[] =>
  Array.from(
    text.matchAll(new RegExp(`${KANJI}*${noun}(?!${NOT_A_LIST_MARK}${KANJI})`, "g")),
    (match) => match[0],
  );

export const listedActorsIn = (text: string, nouns: readonly string[]): string[] => [
  ...new Set(nouns.flatMap((noun) => wholeWords(text, noun))),
];

const TOPIC_PARTICLES = new Set(["は", "が"]);
const COMPOUND_PARTS = new Set(["名詞", "接頭詞"]);
const LIST_MARK = "等";
// 一部・全部 (副詞可能) and 延長 (サ変接続) end like 部 and 長 but name no one.
const PERSON_ENDINGS = new Set(["一般", "接尾", "固有名詞"]);

const namesSomeone = (parts: readonly Token[]): boolean => {
  const last = parts.at(-1);
  const phrase = parts.map((token) => token.surface).join("");
  return last !== undefined && PERSON_ENDINGS.has(last.posDetail1) && ACTOR_SUFFIX.test(phrase);
};

const withoutListMark = (parts: Token[]): Token[] =>
  parts.at(-1)?.surface === LIST_MARK ? parts.slice(0, -1) : parts;

const isTopicMark = (token: Token): boolean =>
  token.pos === "助詞" && TOPIC_PARTICLES.has(token.surface);

const sentenceSubjects = (tokens: readonly Token[]): string[] => {
  const found: string[] = [];
  const run: Token[] = [];
  tokens.forEach((token) => {
    if (COMPOUND_PARTS.has(token.pos)) {
      run.push(token);
      return;
    }
    const parts = withoutListMark(run);
    if (isTopicMark(token) && namesSomeone(parts))
      found.push(parts.map((part) => part.surface).join(""));
    run.length = 0;
  });
  return found;
};

const byCountThenFirstSeen = (words: string[]): string[] => {
  const counts = new Map<string, number>();
  words.forEach((word) => counts.set(word, (counts.get(word) ?? 0) + 1));
  return [...counts.keys()].sort(
    (left, right) => (counts.get(right) ?? 0) - (counts.get(left) ?? 0),
  );
};

// Who the text itself says acts: a noun phrase marked by は or が that ends like an actor's name,
// most often named first, so 正社員 or 利用者 is offered even when no list knows it.
export const documentSubjects = (sentences: readonly Token[][]): string[] =>
  byCountThenFirstSeen(sentences.flatMap(sentenceSubjects));
