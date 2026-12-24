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
// each one. Past the window a long run of spaces after 別表 reads as a list mark, which only keeps a
// bracket open longer.
const WINDOW = 24;
const OUTSIDE_TEXT = "\u0001";

const textBefore = (chars: readonly string[], index: number): string => {
  const from = Math.max(0, index - WINDOW);
  return (from > 0 ? OUTSIDE_TEXT : "") + chars.slice(from, index).join("");
};

const isListMark = (chars: readonly string[], index: number): boolean => {
  if (chars[index] !== "）" && chars[index] !== ")") return false;
  const before = textBefore(chars, index);
  if (!LIST_MARK_BEFORE.test(before)) return false;
  return !(NAMED_NUMBER_BEFORE.test(before) && CLOSE_FOLLOWED_BY.test(chars[index + 1] ?? ""));
};

// Brackets are followed in order and by kind: a closer only closes the bracket it matches, so a
// list mark like 1） never closes an open 「 or （. The stack is the closers still owed.
const follow = (stack: string[], text: string): void => {
  const chars = [...text];
  chars.forEach((char, index) => {
    const closer = CLOSER_OF.get(char);
    if (closer !== undefined) stack.push(closer);
    else if (char === stack[stack.length - 1] && !isListMark(chars, index)) stack.pop();
  });
};

// How many brackets are still open after each line, counted from the start of the text.
export const openBrackets = (articles: readonly Article[]): number[] => {
  const stack: string[] = [];
  return articles.map((article) => {
    follow(stack, article.text.trim());
    return stack.length;
  });
};

// A sentence ends only on a line ending in 。 with every bracket opened so far closed again;
// a 。 inside brackets, or one followed by a closing bracket, does not end it.
export const continuesFlags = (articles: readonly Article[]): boolean[] => {
  const open = openBrackets(articles);
  return articles.map(
    (article, line) => (open[line] ?? 0) > 0 || !article.text.trim().endsWith("。"),
  );
};
