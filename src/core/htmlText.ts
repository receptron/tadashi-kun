import {
  closeCell,
  closeRow,
  closeTable,
  endRowGroup,
  newTableState,
  openCell,
  openRow,
  openTable,
  type TableState,
} from "./htmlTable.js";
import { parseHtml } from "./htmlTableEnds.js";
import { HIDDEN_TAGS, hides } from "./htmlVisibility.js";

const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "body",
  "br",
  "dd",
  "details",
  "dialog",
  "div",
  "dl",
  "dt",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "legend",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "search",
  "section",
  "summary",
  "table",
  "tr",
  "ul",
]);
const CELL_TAGS = new Set(["td", "th"]);
const ROW_GROUP_TAGS = new Set(["thead", "tbody", "tfoot"]);
const TABLE_SCOPES = new Set(["table", "template"]);
// Everything else that may sit in <head>; any other element starts the body, tag or no tag.
const HEAD_TAGS = new Set(["head", "html", "meta", "link", "base", ...HIDDEN_TAGS]);

// 10<sup>2</sup> is not 102, and 10<sup>2</sup>0 is not 10<sup>20</sup>; a mark and brackets
// keep the amounts apart. A script with no visible text gets no mark.
const SCRIPT_MARKS = new Map([
  ["sup", "^("],
  ["sub", "_("],
]);
const SCRIPT_END = ")";

type OpenScript = { index: number; visibleTextAt: number };

export type HtmlTextOptions = {
  // Word writes a soft line break as <br>; it continues the same paragraph.
  lineBreak: "newline" | "space";
  // Word writes its checkboxes as inputs, and whether one is ticked is part of the rule;
  // a web page's own inputs are refused before reading instead.
  checkboxes: "mark" | "skip";
};

const HTML_DEFAULTS: HtmlTextOptions = { lineBreak: "newline", checkboxes: "skip" };

type Collector = {
  options: HtmlTextOptions;
  parts: string[];
  open: boolean[];
  hiddenDepth: number;
  cellDepth: number;
  cellHasText: boolean;
  preDepth: number;
  inHead: boolean;
  visibleText: number;
  scripts: OpenScript[];
  table: TableState;
};

const isHidden = (state: Collector): boolean => state.hiddenDepth > 0 || state.inHead;

const push = (state: Collector, text: string): void => {
  if (!isHidden(state)) state.parts.push(text);
};

// A row is one line, but a second paragraph inside one cell is a line of its own.
const blockBreak = (state: Collector): string =>
  state.cellDepth > 0 && !state.cellHasText ? " " : "\n";

const breakFor = (state: Collector, name: string): string =>
  name === "br" && state.options.lineBreak === "space" ? " " : blockBreak(state);

const onOpen = (state: Collector, name: string, attributes: Record<string, string>): void => {
  if (name === "head") state.inHead = true;
  else if (!HEAD_TAGS.has(name)) state.inHead = false;
  const hidden = hides(name, attributes);
  state.open.push(hidden);
  if (hidden) state.hiddenDepth += 1;
  if (name === "pre") state.preDepth += 1;
  openScript(state, name);
  markCheckbox(state, name, attributes);
  // A template's rows belong to no table on the page, so they get a table state of their own.
  if (TABLE_SCOPES.has(name)) openTable(state.table);
  if (ROW_GROUP_TAGS.has(name)) endRowGroup(state.table);
  if (name === "tr") openRow(state.table, isHidden(state));
  if (CELL_TAGS.has(name)) {
    push(state, openCell(state.table, isHidden(state), attributes));
    state.cellDepth += 1;
    state.cellHasText = false;
  } else if (BLOCK_TAGS.has(name)) push(state, breakFor(state, name));
};

const CHECKED_MARK = "☑";
const UNCHECKED_MARK = "☐";

const markCheckbox = (state: Collector, name: string, attributes: Record<string, string>): void => {
  if (name !== "input" || state.options.checkboxes !== "mark") return;
  if ((attributes.type ?? "").toLowerCase() !== "checkbox") return;
  onText(state, "checked" in attributes ? CHECKED_MARK : UNCHECKED_MARK);
};

const openScript = (state: Collector, name: string): void => {
  const mark = SCRIPT_MARKS.get(name);
  if (mark === undefined) return;
  state.scripts.push({ index: state.parts.length, visibleTextAt: state.visibleText });
  push(state, mark);
};

const closeScript = (state: Collector, name: string): void => {
  const open = SCRIPT_MARKS.has(name) ? state.scripts.pop() : undefined;
  if (open === undefined) return;
  if (state.visibleText > open.visibleTextAt) push(state, SCRIPT_END);
  else state.parts[open.index] = "";
};

const onClose = (state: Collector, name: string): void => {
  closeScript(state, name);
  if (name === "head") state.inHead = false;
  if (CELL_TAGS.has(name)) push(state, closeCell(state.table, isHidden(state)));
  if (ROW_GROUP_TAGS.has(name)) endRowGroup(state.table);
  if (name === "tr") push(state, closeRow(state.table));
  if (TABLE_SCOPES.has(name)) closeTable(state.table);
  const wasHidden = isHidden(state);
  if (state.open.pop() === true) state.hiddenDepth -= 1;
  if (name === "pre") state.preDepth = Math.max(0, state.preDepth - 1);
  if (CELL_TAGS.has(name)) state.cellDepth = Math.max(0, state.cellDepth - 1);
  else if (BLOCK_TAGS.has(name) && name !== "br" && !wasHidden)
    push(state, state.cellDepth > 0 ? " " : "\n");
};

// Line breaks in the source are layout, except inside <pre>.
const onText = (state: Collector, text: string): void => {
  if (state.hiddenDepth > 0) return;
  if (text.trim().length === 0 && state.inHead) return;
  state.inHead = false;
  if (text.trim().length > 0) state.visibleText += 1;
  if (state.cellDepth > 0 && text.trim().length > 0) state.cellHasText = true;
  if (state.preDepth > 0 && state.cellDepth === 0) state.parts.push(text);
  else state.parts.push(text.replace(/\s+/g, " "));
};

const collapseLines = (raw: string): string =>
  raw
    .split("\n")
    .map((line) => line.replace(/[^\S\n]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");

const newCollector = (options: HtmlTextOptions): Collector => ({
  options,
  parts: [],
  open: [],
  hiddenDepth: 0,
  cellDepth: 0,
  cellHasText: false,
  preDepth: 0,
  inHead: false,
  visibleText: 0,
  scripts: [],
  table: newTableState(),
});

// One line per block element, so each paragraph, heading, list item and table row stays apart.
export const htmlToText = (html: string, options: Partial<HtmlTextOptions> = {}): string => {
  const state = newCollector({ ...HTML_DEFAULTS, ...options });
  parseHtml(html, {
    onOpen: (name, attributes) => onOpen(state, name, attributes),
    onClose: (name) => onClose(state, name),
    onText: (text) => onText(state, text),
  });
  return collapseLines(state.parts.join(""));
};
