import type { Article } from "./articles.js";

// Longer than any word the reading looks for, once spaces are taken out.
const CUT_WINDOW = 48;
const SPACES = /[\s\u3000]+/gu;
// A line that looks like an article's head but that the reader did not label as one (第一〇条).
const UNLABELLED_HEAD = /^第[\s\u3000]*[0-9０-９〇一二三四五六七八九十百千]+[\s\u3000]*条/u;

// The text a line break may fall inside, without spaces (a word may be spread over many of them):
// an article's number belongs to its line, an item's does not.
const writtenLine = (article: Article): string =>
  (/^第/u.test(article.label) ? `${article.label}${article.text}` : article.text).replace(
    SPACES,
    "",
  );

// How far past the end of `first` the longest word starting in it runs (0 when none crosses).
// Offsets count UTF-16 units, as lastIndex does.
const reachPast = (words: readonly RegExp[], first: string, following: string): number => {
  const tail = first.slice(-CUT_WINDOW);
  const joined = `${tail}${following.slice(0, CUT_WINDOW)}`;
  const ends = Array.from({ length: tail.length }, (__, start) => start).flatMap((start) =>
    words.map((word) => {
      word.lastIndex = start;
      const found = word.exec(joined);
      return found === null ? 0 : start + found[0].length - tail.length;
    }),
  );
  return Math.max(0, ...ends);
};

// The lines after `line` that the first `reach` units past its end fall on.
const linesReached = (texts: string[], line: number, reach: number): number[] =>
  texts
    .slice(line + 1)
    .reduce(
      (walk: { left: number; lines: number[] }, text, offset) =>
        walk.left <= 0
          ? walk
          : { left: walk.left - text.length, lines: [...walk.lines, line + 1 + offset] },
      { left: reach, lines: [] },
    ).lines;

// Lines a word is cut across, as the set of their indexes. `words` are sticky patterns ("uy").
export const cutLinesBy = (articles: readonly Article[], words: readonly RegExp[]): Set<number> => {
  const texts = articles.map(writtenLine);
  return new Set(
    texts.flatMap((text, line) => {
      const reach = reachPast(words, text, texts.slice(line + 1).join(""));
      return reach > 0 ? [line, ...linesReached(texts, line, reach)] : [];
    }),
  );
};

// Lines that look like an article's head the reader did not label, so the articles are not known.
// An item (① 第1条。) cites an article and is no head.
export const missedHeads = (articles: readonly Article[]): number[] =>
  articles.flatMap((article, line) =>
    !/^第/u.test(article.label) && article.line === undefined && UNLABELLED_HEAD.test(article.text)
      ? [line]
      : [],
  );
