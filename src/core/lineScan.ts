import type { Article } from "./articles.js";
import { PAIRED_CLOSERS, PAIRED_OPENERS } from "./brackets.js";

const CLOSER_OF = new Map(
  [...PAIRED_OPENERS].map((opener, index) => [opener, [...PAIRED_CLOSERS][index]]),
);
// 「1）」 after a space, a mark or the start of the text numbers a list item and closes nothing.
const LIST_MARK_BEFORE = /(?:^|[\s\u3000、。，,：:；;「『])[0-9０-９]{1,2}$/;

// Only a number after a word that names numbered things (「別表 1）を」), then a particle, closes there.
const NAMED_NUMBER_BEFORE = /(?:表|図|様式|号|(?<!事)項|条|章|節|欄)[\s\u3000]*[0-9０-９]{1,2}$/;
const CLOSE_FOLLOWED_BY = /^[をにのはがとでへもや、。，,]/;

// The marks are read from the few characters before the closer, so a long line is not copied for
// each one. Spaces do not count toward the window: the marks need only a handful of other characters,
// however many spaces stand between them (事項      1）).
const WINDOW = 24;
const OUTSIDE_TEXT = "\u0001";

type Line = { chars: readonly string[]; wordAt: readonly number[] };

const lineOf = (text: string): Line => {
  const chars = [...text];
  return {
    chars,
    wordAt: chars.flatMap((char, index) => (/[\s\u3000]/u.test(char) ? [] : [index])),
  };
};

const textBefore = (line: Line, index: number, words: number): string => {
  const from = words > WINDOW ? (line.wordAt[words - WINDOW] ?? 0) : 0;
  return (from > 0 ? OUTSIDE_TEXT : "") + line.chars.slice(from, index).join("");
};

const isListMark = (line: Line, index: number, words: number): boolean => {
  const { chars } = line;
  if (chars[index] !== "）" && chars[index] !== ")") return false;
  const before = textBefore(line, index, words);
  if (!LIST_MARK_BEFORE.test(before)) return false;
  return !(NAMED_NUMBER_BEFORE.test(before) && CLOSE_FOLLOWED_BY.test(chars[index + 1] ?? ""));
};

// A proof that a bracket closed takes any number after a space, a mark or the start (．1）, 100）,
// 別表 1）を) as a possible list mark, and a number running back past the window as one too.
const MAY_BE_LIST_MARK_BEFORE = new RegExp(
  `(?:^|[${OUTSIDE_TEXT}\\s\u3000、。．，,：:；;「『])[0-9０-９]+$`,
  "u",
);
const mayBeListMark = (line: Line, index: number, words: number): boolean =>
  (line.chars[index] === "）" || line.chars[index] === ")") &&
  MAY_BE_LIST_MARK_BEFORE.test(textBefore(line, index, words));

const namedCloser = (line: Line, index: number, words: number): boolean =>
  NAMED_NUMBER_BEFORE.test(textBefore(line, index, words)) &&
  CLOSE_FOLLOWED_BY.test(line.chars[index + 1] ?? "");

// at names where the character stands: its line, then its place in the line.
type MarkTest = (line: Line, index: number, words: number, at: string) => boolean;

// Brackets are followed in order and by kind: a closer only closes the bracket it matches, so a
// list mark like 1） never closes an open 「 or （. The stack is the closers still owed.
const follow = (stack: string[], text: string, row: number, isMark: MarkTest): void => {
  const line = lineOf(text);
  line.chars.reduce((words, char, index) => {
    const closer = CLOSER_OF.get(char);
    if (closer !== undefined) stack.push(closer);
    else if (char === stack[stack.length - 1] && !isMark(line, index, words, `${row}:${index}`))
      stack.pop();
    return /[\s\u3000]/u.test(char) ? words : words + 1;
  }, 0);
};

const openAfterEachLine = (articles: readonly Article[], isMark: MarkTest): number[] => {
  const stack: string[] = [];
  return articles.map((article, row) => {
    follow(stack, article.text.trim(), row, isMark);
    return stack.length;
  });
};

// How many brackets are still open after each line, counted from the start of the text.
export const openBrackets = (articles: readonly Article[]): number[] =>
  openAfterEachLine(articles, isListMark);

// A bracket still owed, with the named numbers followed by a particle (別表 1）を) met while it was
// the innermost one, each of which might have closed it.
type Owed = { closer: string; named: string[] };

const followOwed = (stack: Owed[], text: string, row: number): void => {
  const line = lineOf(text);
  line.chars.reduce((words, char, index) => {
    const closer = CLOSER_OF.get(char);
    const top = stack[stack.length - 1];
    if (closer !== undefined) stack.push({ closer, named: [] });
    else if (top !== undefined && char === top.closer) {
      if (!mayBeListMark(line, index, words)) stack.pop();
      else if (namedCloser(line, index, words)) top.named.push(`${row}:${index}`);
    }
    return /[\s\u3000]/u.test(char) ? words : words + 1;
  }, 0);
};

// The named numbers that closed their bracket: for each bracket nothing else ever closes, the first
// named number met inside it.
const namedClosers = (articles: readonly Article[]): Set<string> => {
  const stack: Owed[] = [];
  articles.forEach((article, row) => followOwed(stack, article.text.trim(), row));
  return new Set(stack.flatMap((owed) => owed.named.slice(0, 1)));
};

// The same for a proof that a line break falls outside brackets, taking every possible list mark as
// one. A named number followed by a particle (別表 1）を) is taken as one too, unless the bracket it
// sits in is never closed otherwise: then it is what closed that bracket.
export const mayBeOpenBrackets = (articles: readonly Article[]): number[] => {
  const closers = namedClosers(articles);
  return openAfterEachLine(
    articles,
    (line, index, words, at) => mayBeListMark(line, index, words) && !closers.has(at),
  );
};

// A sentence ends only on a line ending in 。 with every bracket opened so far closed again;
// a 。 inside brackets, or one followed by a closing bracket, does not end it.
export const continuesFlags = (articles: readonly Article[]): boolean[] => {
  const open = openBrackets(articles);
  return articles.map(
    (article, line) => (open[line] ?? 0) > 0 || !article.text.trim().endsWith("。"),
  );
};
