import { splitArticles } from "./articles.js";

// The clause being rewritten: its label as listed (「1.（2行目）」) and its number as written.
export type EchoTarget = { label: string; marker: string };
export type EchoVerdict = { text: string } | { why: string };

export const EMPTY_TEXT = "直した文が空です";
const NUMBER_ONLY = "直した文が条文の番号だけです";
const LINE_NOTE_IN_TEXT = "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています";
const DOUBLED_NUMBER = "直した文で、条文の番号が二重になります";
const UNREADABLE_NUMBER = "直した文の、条文の番号の書き方が読み取れません";

const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;
const LEADING_GAP = /^[\s\p{Default_Ignorable_Code_Point}]+/u;
const SPACE_FIRST = /^[\s\u3000]/;
const SPACE_LAST = /[\s\u3000]$/;
// The line numbers the clause list adds, which are never part of a clause's text.
const LINE_NOTE = /[（(][0-9]+行目[)）]/;
// Numbers written with letters (第三条, 4条, の2, 2行目, 三); digits, ① and brackets are not
// letters already. Matched with spaces taken out, as 「第 4 条」 is the same number.
const KANJI_DIGITS = "一二三四五六七八九十百千";
const LETTERED_NUMBERS = new RegExp(
  `第?[0-9${KANJI_DIGITS}]+[条項号章節款目]|の[0-9${KANJI_DIGITS}]+|[0-9]+行目|[${KANJI_DIGITS}]+`,
  "g",
);
const SPACES = /[\s\u3000]/g;

// Characters that show nothing are left out of every decision, so they cannot hide a number.
export const visible = (text: string): string => text.replace(INVISIBLE, "").trim();
// Full-width digits, dots and brackets read as the same number; each maps to one character, so
// lengths agree with the text as written.
const FULL_WIDTH_MARKS = /[０-９．（）]/g;
const narrowDigits = (text: string): string =>
  text.replace(FULL_WIDTH_MARKS, (mark) => String.fromCharCode(mark.charCodeAt(0) - 0xfee0));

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

const hasWords = (text: string): boolean =>
  /\p{L}/u.test(text.replace(SPACES, "").replace(LETTERED_NUMBERS, ""));
const hasLineNote = (text: string): boolean => LINE_NOTE.test(text.replace(SPACES, ""));

// 「1.1.」 and 「①3日」 repeat an item's number; only a number ending in a dot can start a decimal
// such as 「1.5倍」, and 「第3条に定める」 is a reference to the clause itself.
const repeatsItemNumber = (text: string, marker: string): boolean => {
  if (marker.length === 0 || marker.startsWith("第") || !text.startsWith(marker)) return false;
  const next = text.slice(marker.length);
  if (next.startsWith(marker)) return true;
  return !(marker.endsWith(".") && /^[0-9]/.test(next));
};

// Permits a text whose own number, if written, comes once and exactly, followed by words;
// anything else is skipped with a reason rather than guessed at.
export const echoVerdict = (proposed: string, target: EchoTarget): EchoVerdict => {
  const own = { label: narrowDigits(target.label), marker: narrowDigits(target.marker) };
  const shown = narrowDigits(visible(proposed));
  const echo = echoLength(shown, own);
  const rest = shown.slice(echo).trim();
  if (rest === "") return { why: EMPTY_TEXT };
  if (hasLineNote(rest)) return { why: LINE_NOTE_IN_TEXT };
  if (echoLength(rest, own) > 0 || repeatsItemNumber(rest, own.marker))
    return { why: DOUBLED_NUMBER };
  if (!hasWords(rest)) return { why: NUMBER_ONLY };
  const original = proposed.trim();
  if (!narrowDigits(original).startsWith(shown.slice(0, echo))) return { why: UNREADABLE_NUMBER };
  return { text: original.slice(echo).replace(LEADING_GAP, "") };
};
