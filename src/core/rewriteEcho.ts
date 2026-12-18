import { splitArticles } from "./articles.js";
import { numberValue } from "./numberValue.js";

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
const SPACES = /[\s\u3000]/g;
// The characters a number is written with: digits, kanji numerals (with the older forms some laws
// use) and ①-⑳. Only these are read as numbers; any other way of writing one is read as text.
const NUMERALS = "0-9〇零一二三四五六七八九十百千万億壱弐参壹貳參拾\u2460-\u2473";
const NUMBER = `[${NUMERALS}](?:[\\s\u3000]*[${NUMERALS}])*`;
const GAP = "[\\s\u3000]*";
// The line numbers the clause list adds, which are never part of a clause's text: in brackets
// anywhere, or leading the text before a space or a colon.
const LINE_NOTE = new RegExp(`[（(]第?[${NUMERALS}]+行目[)）]`);
const LEADING_LINE_LABEL = new RegExp(
  `^(?:第${GAP})?${NUMBER}${GAP}行${GAP}目(?:[\\s\u3000:：]|$)`,
);
// A clause's heading, read for its numbers: 第三条の二, 第 3 条 の 2 and 第3條ノ2 are the same;
// a sub-number has no spaces inside, so 「第三条の二 3 日」 is the heading and a quantity.
// The parser reads only 条 as a clause, so a label is always one of these.
const HEADING = new RegExp(
  `^第${GAP}(${NUMBER})${GAP}([条條])((?:${GAP}[のノ]${GAP}[${NUMERALS}]+)*)(?=[\\s\u3000]|$)`,
);
// The letters a clause number is written with (第三条の二, 2行目, 第壹條); a body has some other
// letter. Digits, ① and brackets are not letters already. Deliberately strict: 「項目」 alone is
// skipped.
const NUMBERING_LETTERS =
  "〇零一二三四五六七八九十百千万億壱弐参壹貳參拾第条條項号章節款目編部のノ行";
const WORD_LETTER = new RegExp(`(?![${NUMBERING_LETTERS}])\\p{L}`, "u");

// Characters that show nothing are left out of every decision, so they cannot hide a number.
export const visible = (text: string): string => text.replace(INVISIBLE, "").trim();
// Full-width digits, dots and brackets read as the same number; each maps to one character, so
// lengths agree with the text as written.
const FULL_WIDTH_MARKS = /[０-９．（）]/g;
const narrowDigits = (text: string): string =>
  text.replace(FULL_WIDTH_MARKS, (mark) => String.fromCharCode(mark.charCodeAt(0) - 0xfee0));

// Line numbers move with position, so two headings match when all but the line number agree.
// A label carries its line number whole (「2行目」) or at its end (「1.（2行目）」); anchoring
// keeps a long run of digits from being retried at every position.
const LABEL_LINE_NUMBER = /^[0-9]+行目$|（[0-9]+行目）$/;
export const sameHeading = (a: string, b: string): boolean =>
  a.replace(LABEL_LINE_NUMBER, "") === b.replace(LABEL_LINE_NUMBER, "");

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

const hasWords = (text: string): boolean => WORD_LETTER.test(text);
const hasLineNote = (text: string): boolean =>
  LINE_NOTE.test(text.replace(SPACES, "")) || LEADING_LINE_LABEL.test(text);

const headingNumbers = (text: string): string | null => {
  const found = HEADING.exec(text);
  if (found === null) return null;
  const subNumbers = found[3]
    .replace(SPACES, "")
    .split(/[のノ]/)
    .slice(1);
  const unit = found[2] === "條" ? "条" : found[2];
  return [found[1], ...subNumbers].map(numberValue).join("の") + unit;
};
// 「第三条 新。」 and 「第03条 新。」 write the clause's own number a second time.
const repeatsHeading = (text: string, label: string): boolean => {
  const own = headingNumbers(label);
  return own !== null && headingNumbers(text) === own;
};

// An item's number as the parser writes one: 1. 1) (1) or ①, with spaces allowed inside and the
// number in any numeral (（一）, 01.). A plain number always has its dot or brackets, so 「3日」
// is no item and ③ never reads as one.
const ITEM_NUMBER = new RegExp(
  `^(?:([\u2460-\u2473])|(\\()${GAP}(${NUMBER})${GAP}(\\))|(${NUMBER})${GAP}([.)]))`,
);
const itemNumber = (text: string): { key: string; length: number } | null => {
  const found = ITEM_NUMBER.exec(text);
  if (found === null) return null;
  const [, circled, open, inBrackets, close, bare, after] = found;
  const key =
    circled !== undefined
      ? numberValue(circled)
      : `${open ?? ""}${numberValue(inBrackets ?? bare)}${close ?? after}`;
  return { key, length: found[0].length };
};

const isDecimalStart = (written: string): boolean => /^[0-9]+\.$/.test(written);

// 「1.1.」 and 「①①3日」 repeat an item's number; only digits and a dot with nothing between can
// start a decimal such as 「1.5倍」, and not a line label (1.2行目：); 「第3条に定める」 is a reference.
const repeatsItemNumber = (text: string, marker: string): boolean => {
  const own = itemNumber(marker);
  const written = itemNumber(text);
  if (own === null || written?.key !== own.key) return false;
  const next = text.slice(written.length);
  if (itemNumber(next)?.key === own.key) return true;
  return !(
    isDecimalStart(text.slice(0, written.length)) &&
    /^[0-9]/.test(next) &&
    !hasLineNote(next)
  );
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
  const doubled =
    echoLength(rest, own) > 0 ||
    repeatsHeading(rest, own.label) ||
    repeatsItemNumber(rest, own.marker);
  if (doubled) return { why: DOUBLED_NUMBER };
  if (!hasWords(rest)) return { why: NUMBER_ONLY };
  const original = proposed.trim();
  if (!narrowDigits(original).startsWith(shown.slice(0, echo))) return { why: UNREADABLE_NUMBER };
  return { text: original.slice(echo).replace(LEADING_GAP, "") };
};
