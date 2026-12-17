import { cellSpans } from "./htmlTable.js";

// The layout keeps what the text can lose: every visible element a piece of text sits in, and how
// far each cell spans. Only styling inside a line is left out, so restyling a word changes
// nothing; an element not listed here counts, so a new kind of element cannot hide a move.
const INLINE_TAGS = new Set([
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "big",
  "cite",
  "code",
  "data",
  "del",
  "dfn",
  "em",
  "font",
  "i",
  "ins",
  "kbd",
  "label",
  "mark",
  "nobr",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strike",
  "strong",
  "sub",
  "sup",
  "time",
  "tt",
  "u",
  "var",
  "wbr",
]);
const CELL_TAGS = new Set(["td", "th"]);
const OPEN = "<";
const CLOSE = ">";
const TEXT = "t";

export const recordOpen = (
  layout: string[],
  name: string,
  attributes: Record<string, string>,
): void => {
  if (INLINE_TAGS.has(name)) return;
  const spans = CELL_TAGS.has(name) ? ` ${cellSpans(attributes)}` : "";
  layout.push(`${OPEN}${name}${spans}`);
};

export const recordClose = (layout: string[], name: string): void => {
  if (!INLINE_TAGS.has(name)) layout.push(`${CLOSE}${name}`);
};

// Text split only by styling is one piece of text, as a reader sees it.
export const recordText = (layout: string[], text: string): void => {
  const last = layout.length - 1;
  if (layout[last]?.startsWith(TEXT) === true) layout[last] += text;
  else layout.push(`${TEXT}${text}`);
};

const entryOf = (entry: string): string => {
  if (!entry.startsWith(TEXT)) return entry;
  const text = entry.slice(TEXT.length).replace(/\s+/g, " ").trim();
  return text.length === 0 ? "" : `${TEXT}${JSON.stringify(text)}`;
};

const cellDepthChange = (entry: string): number => {
  const name = entry.slice(1).split(" ")[0] ?? "";
  if (!CELL_TAGS.has(name)) return 0;
  return entry.startsWith(OPEN) ? 1 : -1;
};

// Outside a cell an element with nothing in it shows nothing, so a blank line or a row group
// of hidden rows changes nothing; inside a cell an empty paragraph still moves what follows down.
const addEntry = (kept: string[], depth: { cells: number }, entry: string): string[] => {
  const name = entry.slice(1);
  if (entry.startsWith(CLOSE) && depth.cells === 0 && kept.at(-1) === `${OPEN}${name}`) {
    kept.pop();
    return kept;
  }
  depth.cells += cellDepthChange(entry);
  kept.push(entry);
  return kept;
};

export const finishLayout = (layout: string[]): string => {
  const depth = { cells: 0 };
  return layout
    .map(entryOf)
    .filter((entry) => entry.length > 0)
    .reduce((kept: string[], entry) => addEntry(kept, depth, entry), [])
    .join("\n");
};
