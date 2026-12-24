// Finds the JSON objects written inside a model's answer, which may wrap them in prose or fences.

type Span = { start: number; end: number };
export type JsonCandidate = { text: string; value: unknown };

// Nested invalid spans could otherwise be parsed over and over; past this many characters read
// per character of answer, the remaining spans are not tried.
const PARSE_BUDGET_PER_CHARACTER = 4;

// One pass: every brace that closes gives a span, even when an earlier brace in prose never closes.
// Strings are tracked only inside braces, so quoted braces and backticks are not counted.
const closedSpans = (text: string): Span[] => {
  const opens: number[] = [];
  const state = { inString: false, escaped: false };
  const spans: Span[] = [];
  text.split("").forEach((character, index) => {
    if (state.escaped) state.escaped = false;
    else if (state.inString && character === "\\") state.escaped = true;
    else if (opens.length > 0 && character === '"') state.inString = !state.inString;
    else if (state.inString) return;
    else if (character === "{") opens.push(index);
    else if (character === "}" && opens.length > 0)
      spans.push({ start: opens.pop() ?? index, end: index });
  });
  return spans.sort((left, right) => left.start - right.start || right.end - left.end);
};

const parsed = (text: string): { ok: true; value: unknown } | { ok: false } => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
};

const inside = (span: Span, outer: Span): boolean =>
  span.start > outer.start && span.end < outer.end;

// The outermost spans that read as JSON, in the order they are written; a value nested in an
// accepted object is part of it, not an answer of its own. Accepted spans never overlap and come
// in order, so only the latest can contain the next.
export const jsonObjectCandidates = (text: string): JsonCandidate[] => {
  const budget = { left: text.length * PARSE_BUDGET_PER_CHARACTER };
  const accepted: (Span & JsonCandidate)[] = [];
  closedSpans(text).forEach((span) => {
    const last = accepted.at(-1);
    if (budget.left <= 0 || (last !== undefined && inside(span, last))) return;
    const candidateText = text.slice(span.start, span.end + 1);
    budget.left -= candidateText.length;
    const result = parsed(candidateText);
    if (result.ok) accepted.push({ ...span, text: candidateText, value: result.value });
  });
  return accepted.map(({ text: candidateText, value }) => ({ text: candidateText, value }));
};
