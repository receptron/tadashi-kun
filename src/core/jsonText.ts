// Finds a JSON object written inside a model's answer, which may wrap it in prose or a fenced block.

type Span = { start: number; end: number };

const FENCE = /```(?:json)?/;

// Walks one object from an opening brace, so braces and backticks inside strings are not counted.
// Code units are enough: every character that matters here is ASCII.
const closingBrace = (text: string, start: number): number | null => {
  const state = { depth: 0, inString: false, escaped: false };
  const found = text
    .slice(start)
    .split("")
    .findIndex((character) => {
      if (state.escaped) state.escaped = false;
      else if (state.inString && character === "\\") state.escaped = true;
      else if (character === '"') state.inString = !state.inString;
      else if (!state.inString && character === "{") state.depth += 1;
      else if (!state.inString && character === "}") state.depth -= 1;
      return state.depth === 0 && !state.inString;
    });
  return found < 0 ? null : start + found;
};

const parses = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

const openingBraces = (text: string, from: number): number[] =>
  text.split("").flatMap((character, index) => (character === "{" && index >= from ? [index] : []));

// The first object, at or after `from`, that closes and reads as JSON. An object that never
// closes means none after it can either, so the search stops there.
const firstObject = (text: string, from: number): Span | null => {
  const search: { found: Span | null } = { found: null };
  openingBraces(text, from).some((start) => {
    const end = closingBrace(text, start);
    if (end === null) return true;
    if (!parses(text.slice(start, end + 1))) return false;
    search.found = { start, end };
    return true;
  });
  return search.found;
};

// A fence counts only when it is not quoted inside the first object; then the object after it wins,
// as a fenced block is where an answer is put.
export const findJsonObject = (text: string): string | null => {
  const first = firstObject(text, 0);
  const fence = FENCE.exec(text);
  const quoted =
    fence !== null && first !== null && fence.index > first.start && fence.index < first.end;
  const afterFence =
    fence === null || quoted ? null : firstObject(text, fence.index + fence[0].length);
  const chosen = afterFence ?? first;
  return chosen === null ? null : text.slice(chosen.start, chosen.end + 1);
};
