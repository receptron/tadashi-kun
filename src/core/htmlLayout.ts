import { cellSpans } from "./htmlTable.js";

// The layout keeps which table, row, cell and paragraph each piece of text is in. Of what reaches
// this reader, it records every element and attribute but those named below, so one not foreseen
// still counts. What the conversion or the visibility rules drop before this is not compared.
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
// Which styling tag carries an attribute does not move anything; the attribute might.
const INLINE_NAME = "inline";
const CELL_TAGS = new Set(["td", "th"]);
const SPAN_ATTRIBUTES = new Set(["colspan", "rowspan"]);
// Data for machines, never shown.
const METADATA_TAGS = new Set(["meta", "link", "base"]);
// A bare paragraph or division with nothing in it has no height, so a blank line changes nothing;
// inside a cell it still moves what follows down.
const COLLAPSING_TAGS = new Set(["p", "div"]);
// A table or row group with no row shown shows nothing, inside a cell or not.
const TABLE_PARTS = new Set(["table", "thead", "tbody", "tfoot"]);
const OPEN = "<";
const CLOSE = ">";
const TEXT = "t";
const VERBATIM = "v";
// Text a reader sees as written, line breaks and all.
export const VERBATIM_TAGS = new Set(["pre", "textarea"]);

// Word text is spacing as written; in a web page, runs of ASCII spaces fold to one.
export type LayoutSpaces = "verbatim" | "html";

export const showsInLayout = (name: string, attributes: Record<string, string>): boolean =>
  !METADATA_TAGS.has(name) &&
  (name !== "input" || (attributes.type ?? "").toLowerCase() !== "hidden");

const layoutName = (name: string): string => (INLINE_TAGS.has(name) ? INLINE_NAME : name);

const attributeList = (name: string, attributes: Record<string, string>): string[] =>
  Object.entries(attributes)
    .filter(([key]) => !(CELL_TAGS.has(name) && SPAN_ATTRIBUTES.has(key)))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`);

// Returns whether the element was recorded, so its close is recorded the same way.
// A row lists the columns a cell above still covers: which ones a box sits beside can differ
// where the text cannot show it, as at a hidden row or a Word header row.
export const recordOpen = (
  layout: string[],
  name: string,
  attributes: Record<string, string>,
  coveredColumns: number[] = [],
): boolean => {
  const listed = attributeList(name, attributes);
  if (INLINE_TAGS.has(name) && listed.length === 0) return false;
  const spans = CELL_TAGS.has(name) ? [cellSpans(attributes)] : [];
  // No attribute is written without "=", so this cannot pass for one.
  const covered = coveredColumns.length > 0 ? [`^${coveredColumns.join(",")}`] : [];
  layout.push([`${OPEN}${layoutName(name)}`, ...spans, ...covered, ...listed].join(" "));
  return true;
};

export const recordClose = (layout: string[], name: string): void => {
  layout.push(`${CLOSE}${layoutName(name)}`);
};

// Text split only by styling is one piece of text, as a reader sees it.
export const recordText = (layout: string[], text: string, verbatim: boolean): void => {
  const kind = verbatim ? VERBATIM : TEXT;
  const last = layout.length - 1;
  if (layout[last]?.startsWith(kind) === true) layout[last] += text;
  else layout.push(`${kind}${text}`);
};

const isText = (entry: string): boolean => entry.startsWith(TEXT) || entry.startsWith(VERBATIM);

// An anchor with nothing in it, such as a Word bookmark, is taken out before the text around it
// is joined, so a bookmark inside a word leaves the word whole.
const keepText = (kept: string[], entry: string): void => {
  const last = kept.at(-1);
  if (last !== undefined && isText(entry) && last[0] === entry[0])
    kept[kept.length - 1] = last + entry.slice(1);
  else kept.push(entry);
};

const isOpenInline = (entry: string | undefined): boolean =>
  entry?.startsWith(`${OPEN}${INLINE_NAME}`) === true;

// Spaces that HTML folds show nothing inside an empty link, so they join the text around it.
const FOLDED_ONLY = /^[\t\n\f\r ]*$/;
const holdsFoldedSpaces = (kept: string[], spaces: LayoutSpaces): boolean => {
  const last = kept.at(-1) ?? "";
  return (
    spaces === "html" &&
    last.startsWith(TEXT) &&
    FOLDED_ONLY.test(last.slice(TEXT.length)) &&
    isOpenInline(kept.at(-2))
  );
};

const withoutEmptyStyling = (layout: string[], spaces: LayoutSpaces): string[] =>
  layout.reduce((kept: string[], entry) => {
    if (entry === `${CLOSE}${INLINE_NAME}` && isOpenInline(kept.at(-1))) kept.pop();
    else if (entry === `${CLOSE}${INLINE_NAME}` && holdsFoldedSpaces(kept, spaces)) {
      const folded = kept.pop() ?? "";
      kept.pop();
      keepText(kept, folded);
    } else keepText(kept, entry);
    return kept;
  }, []);

// HTML folds only ASCII spaces; a full-width or no-break space still moves what follows.
const ASCII_SPACES = /[\t\n\f\r ]+/g;

const entryOf = (entry: string, spaces: LayoutSpaces): string => {
  const verbatim = entry.startsWith(VERBATIM) || (entry.startsWith(TEXT) && spaces === "verbatim");
  if (verbatim) return `${TEXT}${JSON.stringify(entry.slice(1))}`;
  if (!entry.startsWith(TEXT)) return entry;
  const text = entry.slice(TEXT.length).replace(ASCII_SPACES, " ").replace(/^ | $/g, "");
  return text.length === 0 ? "" : `${TEXT}${JSON.stringify(text)}`;
};

const nameOf = (entry: string): string => entry.slice(1).split(" ")[0] ?? "";

const cellDepthChange = (entry: string): number => {
  if (!CELL_TAGS.has(nameOf(entry))) return 0;
  return entry.startsWith(OPEN) ? 1 : -1;
};

// Styling around nothing, such as a Word bookmark's anchor, shows nothing anywhere.
const dropsWhenEmpty = (opened: string, name: string, cells: number): boolean =>
  TABLE_PARTS.has(name) ||
  name === INLINE_NAME ||
  (cells === 0 && COLLAPSING_TAGS.has(name) && opened === `${OPEN}${name}`);

type LayoutState = { cells: number };

const keepEntry = (kept: string[], state: LayoutState, entry: string): string[] => {
  state.cells += cellDepthChange(entry);
  kept.push(entry);
  return kept;
};

const addEntry = (kept: string[], state: LayoutState, entry: string): string[] => {
  const name = nameOf(entry);
  const opened = kept.at(-1);
  const isOwnOpen = opened !== undefined && opened.startsWith(OPEN) && nameOf(opened) === name;
  if (!(entry.startsWith(CLOSE) && isOwnOpen && dropsWhenEmpty(opened, name, state.cells))) {
    return keepEntry(kept, state, entry);
  }
  kept.pop();
  return kept;
};

export const finishLayout = (layout: string[], spaces: LayoutSpaces): string => {
  const state: LayoutState = { cells: 0 };
  return withoutEmptyStyling(layout, spaces)
    .map((entry) => entryOf(entry, spaces))
    .filter((entry) => entry.length > 0)
    .reduce((kept: string[], entry) => addEntry(kept, state, entry), [])
    .join("\n");
};
