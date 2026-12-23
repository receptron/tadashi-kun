import { PAIRED_CLOSERS, PAIRED_OPENERS, PARENTHESES } from "./brackets.js";

// Every paired bracket but a parenthesis encloses text shown or cited (画面に【…】と表示する).
const isQuoteMark = (unit: string): boolean => !PARENTHESES.includes(unit);
const CLOSER_OF = new Map(
  [...PAIRED_OPENERS]
    .map((opener, index): [string, string] => [opener, [...PAIRED_CLOSERS][index]])
    .filter(([opener]) => isQuoteMark(opener)),
);
const CLOSE_QUOTES = new Set(CLOSER_OF.values());
// Any other opening punctuation (‘ « 〖 …) is a quotation too, closed by any closing punctuation; an
// apostrophe (’) outside every quotation then counts as a stray close, which only ever skips text.
const OTHER_OPEN = /^[\p{Ps}\p{Pi}]$/u;
const OTHER_CLOSE = /^[\p{Pe}\p{Pf}]$/u;
// Longer than one unit, so no character of the text is ever equal to it.
const ANY_CLOSER = "any closing mark";
const closerOf = (unit: string): string | undefined =>
  CLOSER_OF.get(unit) ?? (OTHER_OPEN.test(unit) && isQuoteMark(unit) ? ANY_CLOSER : undefined);
const isOtherClose = (unit: string): boolean => OTHER_CLOSE.test(unit) && isQuoteMark(unit);
// An apostrophe between Latin letters (Don’t) is part of a word, not a closing mark.
const APOSTROPHE = "’";
const LATIN_LETTER = /^\p{Script=Latin}$/u;
const markAt = (text: string, at: number): string => {
  const unit = text[at];
  const inWord = LATIN_LETTER.test(text[at - 1] ?? "") && LATIN_LETTER.test(text[at + 1] ?? "");
  return unit === APOSTROPHE && inWord ? "" : unit;
};
const closes = (awaited: Awaited, unit: string): boolean =>
  unit === awaited.closer || (awaited.closer === ANY_CLOSER && isOtherClose(unit));
const STRAIGHT_QUOTES = new Set(['"', "＂"]);

// The closers still awaited, innermost first. Shared, never mutated, so a step costs the same however
// deep the quotation is.
type Awaited = { closer: string; outer: Awaited | null };
// The straight mark that opened the quotation still open, if any: only the same mark closes it.
export type QuoteState = { awaited: Awaited | null; straight: string | null };

export const NO_QUOTE: QuoteState = { awaited: null, straight: null };

// Inside one kind of quotation the other kind is plain text: 入力欄に「"」を入力する leaves no quotation
// open, and neither does "「" in a straight quotation. A closer of another kind inside a quotation is
// plain text too (『閉じ角括弧「]」を入力する』 stays open after the ]).
const stepQuote = (state: QuoteState, unit: string): QuoteState => {
  if (state.straight !== null) return unit === state.straight ? NO_QUOTE : state;
  const closer = closerOf(unit);
  if (closer !== undefined) return { ...state, awaited: { closer, outer: state.awaited } };
  if (state.awaited !== null && closes(state.awaited, unit)) {
    return { ...state, awaited: state.awaited.outer };
  }
  return STRAIGHT_QUOTES.has(unit) && state.awaited === null ? { ...state, straight: unit } : state;
};

export const isInsideQuote = (state: QuoteState): boolean =>
  state.awaited !== null || state.straight !== null;

// A closing mark met outside every quotation closes one opened before the text began: an article line
// that starts midway through quoted text (…証明書」と表示する).
export const isStrayClose = (text: string, at: number, stateBefore: QuoteState): boolean => {
  const unit = markAt(text, at);
  return (CLOSE_QUOTES.has(unit) || isOtherClose(unit)) && !isInsideQuote(stateBefore);
};

// The state before each UTF-16 unit of the text, in one pass, and the state after its last unit.
export type QuoteStates = { before: QuoteState[]; end: QuoteState };

export const quoteStates = (text: string, start: QuoteState): QuoteStates =>
  text.split("").reduce<QuoteStates>(
    ({ before, end }, _unit, at) => {
      before.push(end);
      return { before, end: stepQuote(end, markAt(text, at)) };
    },
    { before: [], end: start },
  );

// Whether a quotation is open where each line starts, carried over from the lines before it: a quoted
// glossary can span lines (『用語の説明 / 「管理者」とは、… / 以上』).
export const quoteStatesAtLineStarts = (texts: string[]): QuoteState[] =>
  texts.reduce<{ starts: QuoteState[]; quote: QuoteState }>(
    ({ starts, quote }, text) => {
      starts.push(quote);
      return { starts, quote: quoteStates(text, quote).end };
    },
    { starts: [], quote: NO_QUOTE },
  ).starts;
