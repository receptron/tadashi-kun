import { splitArticles } from "./articles.js";

// The clause being rewritten: its label as listed (「1.（2行目）」) and its number as written.
export type EchoTarget = { label: string; marker: string };
export type EchoVerdict = { text: string } | { why: string };

export const EMPTY_TEXT = "直した文が空です";
const NUMBER_ONLY = "直した文が条文の番号だけです";
const DOUBLED_NUMBER = "直した文で、条文の番号が二重になります";
const UNREADABLE_NUMBER = "直した文の、条文の番号の書き方が読み取れません";

const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;
const LEADING_GAP = /^[\s\p{Default_Ignorable_Code_Point}]+/u;
const SPACE_FIRST = /^[\s\u3000]/;
const SPACE_LAST = /[\s\u3000]$/;
// No clause text runs this many numbers before its words, so the check stops there.
const MAX_HEADINGS = 8;

// Characters that show nothing are left out of every decision, so they cannot hide a number.
export const visible = (text: string): string => text.replace(INVISIBLE, "").trim();

const isLineNumber = (label: string): boolean => label.includes("行目");
// Line numbers move with position, so two headings match when all but the line number agree.
export const sameHeading = (a: string, b: string): boolean =>
  a.replace(/[0-9]+行目/, "") === b.replace(/[0-9]+行目/, "");

// The listed label is the number plus 「（n行目）」, so at most one of the two can precede a space.
const exactEcho = (text: string, target: EchoTarget): number => {
  const echo = [target.label, target.marker]
    .filter((head) => head.length > 0)
    .find(
      (head) =>
        text === head || (text.startsWith(head) && SPACE_FIRST.test(text.slice(head.length))),
    );
  return echo?.length ?? 0;
};

// 「第 3 条 新。」 echoes 第3条 as the parser reads it; 「第3条に定める」 has no space and is text.
const parsedEcho = (text: string, target: EchoTarget): number => {
  const parsed = splitArticles(text)[0];
  if (parsed === undefined || !sameHeading(parsed.label, target.label)) return 0;
  if (!text.endsWith(parsed.text)) return 0;
  const head = text.slice(0, text.length - parsed.text.length);
  const echoed = head.trim().length > 0 && (parsed.text === "" || SPACE_LAST.test(head));
  return echoed ? head.length : 0;
};

const echoLength = (text: string, target: EchoTarget): number =>
  exactEcho(text, target) || parsedEcho(text, target);

const isNumbersOnly = (text: string, depth = 0): boolean => {
  if (text === "") return depth > 0;
  if (depth >= MAX_HEADINGS) return true;
  const parsed = splitArticles(text)[0];
  if (parsed === undefined || isLineNumber(parsed.label)) return false;
  return isNumbersOnly(parsed.text.trim(), depth + 1);
};

// Permits a text whose own number, if written, comes once and exactly, followed by words;
// anything else is skipped with a reason rather than guessed at.
export const echoVerdict = (proposed: string, target: EchoTarget): EchoVerdict => {
  const shown = visible(proposed);
  const echo = echoLength(shown, target);
  const rest = shown.slice(echo).trim();
  if (rest === "") return { why: EMPTY_TEXT };
  if (isNumbersOnly(rest)) return { why: NUMBER_ONLY };
  if (echoLength(rest, target) > 0) return { why: DOUBLED_NUMBER };
  const original = proposed.trim();
  if (!original.startsWith(shown.slice(0, echo))) return { why: UNREADABLE_NUMBER };
  return { text: original.slice(echo).replace(LEADING_GAP, "") };
};
