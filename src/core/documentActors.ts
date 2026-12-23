import type { Token } from "./detect.js";

// Endings of words that name someone who acts: 申請者, 部長, 総務部, 経理課, 社員, 当社.
export const ACTOR_SUFFIX = /(者|長|部|課|員|社)$/;

const TOPIC_PARTICLES = new Set(["は", "が"]);
const COMPOUND_PARTS = new Set(["名詞", "接頭詞"]);
const LIST_MARK = "等";

const nounRuns = (tokens: readonly Token[]): Token[][] => {
  const runs: Token[][] = [[]];
  tokens.forEach((token) => {
    if (COMPOUND_PARTS.has(token.pos)) runs[runs.length - 1].push(token);
    else runs.push([]);
  });
  return runs.filter((run) => run.length > 0);
};

const attaches = (token: Token | undefined): boolean =>
  token?.posDetail1 === "接尾" && token.surface !== LIST_MARK;

// A role is a few words long (所属上長, 契約社員); a longer run of nouns is not one name.
const MAX_WORD_TOKENS = 4;

// Where the word ending at each token may begin: a new word starts after 等 (従業員等本人).
const wordStarts = (run: readonly Token[]): number[] =>
  run.reduce<number[]>((starts, _, index) => {
    const afterListMark = index > 0 && run[index - 1].surface === LIST_MARK;
    starts.push(afterListMark ? index : (starts[index - 1] ?? 0));
    return starts;
  }, []);

// The word ends where the next token does not attach to it: 所属上長 in 所属上長宛, 社員 in
// 社員各位 or 社員等, but not 会社 in 会社員, whose 員 belongs to the word.
const wordsIn = (run: readonly Token[]): string[] => {
  const starts = wordStarts(run);
  return run.flatMap((_, end) => {
    if (attaches(run[end + 1])) return [];
    const start = Math.max(starts[end], end - MAX_WORD_TOKENS + 1);
    return [
      run
        .slice(start, end + 1)
        .map((token) => token.surface)
        .join(""),
    ];
  });
};

// A listed word is offered as the whole word it ends, 正社員 rather than 社員.
export const listedActorsIn = (
  sentences: readonly Token[][],
  nouns: readonly string[],
): string[] => {
  const words = sentences.flatMap((tokens) => nounRuns(tokens).flatMap(wordsIn));
  return [...new Set(nouns.flatMap((noun) => words.filter((word) => word.endsWith(noun))))];
};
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
