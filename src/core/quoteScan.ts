import { PAIRED_CLOSERS, PAIRED_OPENERS, PARENTHESES } from "./brackets.js";

// Every paired bracket but a parenthesis encloses text shown or cited (画面に【…】と表示する).
const isQuoteMark = (unit: string): boolean => !PARENTHESES.includes(unit);
const OPEN_QUOTES = new Set([...PAIRED_OPENERS].filter(isQuoteMark));
const CLOSE_QUOTES = new Set([...PAIRED_CLOSERS].filter(isQuoteMark));
const STRAIGHT_QUOTES = new Set(['"', "＂"]);

export type QuoteState = { depth: number; straight: boolean };

export const NO_QUOTE: QuoteState = { depth: 0, straight: false };

// Inside one kind of quotation the other kind is plain text: 入力欄に「"」を入力する leaves no quotation
// open, and neither does "「" in a straight quotation.
const stepQuote = (state: QuoteState, unit: string): QuoteState => {
  if (state.straight) return STRAIGHT_QUOTES.has(unit) ? NO_QUOTE : state;
  if (OPEN_QUOTES.has(unit)) return { ...state, depth: state.depth + 1 };
  if (CLOSE_QUOTES.has(unit)) return { ...state, depth: Math.max(0, state.depth - 1) };
  return STRAIGHT_QUOTES.has(unit) && state.depth === 0 ? { ...state, straight: true } : state;
};

export const isInsideQuote = (state: QuoteState): boolean => state.depth > 0 || state.straight;

// A closing mark met outside every quotation closes one opened before the text began: an article line
// that starts midway through quoted text (…証明書」と表示する).
export const isStrayClose = (unit: string, stateBefore: QuoteState): boolean =>
  CLOSE_QUOTES.has(unit) && !isInsideQuote(stateBefore);

// The state before each UTF-16 unit of the text, in one pass, and the state after its last unit.
export type QuoteStates = { before: QuoteState[]; end: QuoteState };

export const quoteStates = (text: string, start: QuoteState): QuoteStates =>
  text.split("").reduce<QuoteStates>(
    ({ before, end }, unit) => {
      before.push(end);
      return { before, end: stepQuote(end, unit) };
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
