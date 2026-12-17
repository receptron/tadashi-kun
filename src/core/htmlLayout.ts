import { cellSpans } from "./htmlTable.js";

// The layout keeps what the text can lose: every visible element a piece of text sits in, how far
// each cell spans, which way text runs, and the spacing that sets where a mark sits. Only styling
// inside a line is left out, so restyling a word changes nothing; an element not listed here
// counts, so a new kind of element cannot hide a move.
const INLINE_TAGS = new Set([
  "a",
  "abbr",
  "b",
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
// A table or row group with no row shown shows nothing, inside a cell or not.
const TABLE_PARTS = new Set(["table", "thead", "tbody", "tfoot"]);
// A row keeps its place in a span and a line break moves what follows, even with nothing in them.
const SHOWN_EMPTY = new Set(["tr", "br", "hr"]);
const OPEN = "<";
const CLOSE = ">";
const TEXT = "t";
const VERBATIM = "v";

export type LayoutOptions = { keepTabs: boolean };

// A hidden input shows nothing, wherever it sits.
export const showsInLayout = (name: string, attributes: Record<string, string>): boolean =>
  name !== "input" || (attributes.type ?? "").toLowerCase() !== "hidden";

const recordsTag = (name: string, attributes: Record<string, string>): boolean =>
  !INLINE_TAGS.has(name) || attributes.dir !== undefined;

const describe = (name: string, attributes: Record<string, string>): string => {
  const spans = CELL_TAGS.has(name) ? ` ${cellSpans(attributes)}` : "";
  const direction = attributes.dir === undefined ? "" : ` dir=${attributes.dir.toLowerCase()}`;
  return `${name}${spans}${direction}`;
};

// Returns whether the element was recorded, so its close is recorded the same way.
export const recordOpen = (
  layout: string[],
  name: string,
  attributes: Record<string, string>,
): boolean => {
  if (!recordsTag(name, attributes)) return false;
  layout.push(`${OPEN}${describe(name, attributes)}`);
  return true;
};

export const recordClose = (layout: string[], name: string): void => {
  layout.push(`${CLOSE}${name}`);
};

// Text split only by styling is one piece of text, as a reader sees it; text in <pre> keeps its
// spacing, as a reader sees that too.
export const recordText = (layout: string[], text: string, verbatim: boolean): void => {
  const kind = verbatim ? VERBATIM : TEXT;
  const last = layout.length - 1;
  if (layout[last]?.startsWith(kind) === true) layout[last] += text;
  else layout.push(`${kind}${text}`);
};

// HTML folds only ASCII spaces; a full-width space or a no-break space still moves what follows,
// and so does a Word tab.
const foldedSpaces = (keepTabs: boolean): RegExp => (keepTabs ? /[\n\f\r ]+/g : /[\t\n\f\r ]+/g);

const entryOf = (entry: string, options: LayoutOptions): string => {
  if (entry.startsWith(VERBATIM)) return `${TEXT}${JSON.stringify(entry.slice(VERBATIM.length))}`;
  if (!entry.startsWith(TEXT)) return entry;
  const folded = entry.slice(TEXT.length).replace(foldedSpaces(options.keepTabs), " ");
  const text = folded.replace(/^ | $/g, "");
  return text.length === 0 ? "" : `${TEXT}${JSON.stringify(text)}`;
};

const nameOf = (entry: string): string => entry.slice(1).split(" ")[0] ?? "";

const cellDepthChange = (entry: string): number => {
  if (!CELL_TAGS.has(nameOf(entry))) return 0;
  return entry.startsWith(OPEN) ? 1 : -1;
};

// An empty paragraph outside a cell shows nothing, so a blank line changes nothing; inside a cell
// it moves what follows down.
const dropsWhenEmpty = (name: string, cells: number): boolean =>
  !SHOWN_EMPTY.has(name) && (cells === 0 || TABLE_PARTS.has(name));

const addEntry = (kept: string[], depth: { cells: number }, entry: string): string[] => {
  const name = nameOf(entry);
  const opened = kept.at(-1);
  const isOwnOpen = opened !== undefined && opened.startsWith(OPEN) && nameOf(opened) === name;
  if (entry.startsWith(CLOSE) && isOwnOpen && dropsWhenEmpty(name, depth.cells)) {
    kept.pop();
    return kept;
  }
  depth.cells += cellDepthChange(entry);
  kept.push(entry);
  return kept;
};

export const finishLayout = (layout: string[], options: LayoutOptions): string => {
  const depth = { cells: 0 };
  return layout
    .map((entry) => entryOf(entry, options))
    .filter((entry) => entry.length > 0)
    .reduce((kept: string[], entry) => addEntry(kept, depth, entry), [])
    .join("\n");
};
