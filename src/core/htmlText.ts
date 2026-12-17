import {
  cellIndent,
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
import { walkHtml } from "./htmlTree.js";
import { hides } from "./htmlVisibility.js";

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
const ROW_TAGS = new Set(["table", "caption", "tr"]);
const ROW_GROUP_TAGS = new Set(["thead", "tbody", "tfoot"]);
// A template's rows belong to no table on the page, so they get a table state of their own.
const TABLE_SCOPES = new Set(["table", "template"]);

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
  // A Word table has no row groups: mammoth's thead is only its header rows, and a merged cell
  // reaches down past it as it does in Word.
  rowGroups: "separate" | "joined";
};

const HTML_DEFAULTS: HtmlTextOptions = {
  lineBreak: "newline",
  checkboxes: "skip",
  rowGroups: "separate",
};

const endGroup = (state: Collector, name: string): void => {
  if (ROW_GROUP_TAGS.has(name) && state.options.rowGroups === "separate") endRowGroup(state.table);
};

type Collector = {
  options: HtmlTextOptions;
  parts: string[];
  open: boolean[];
  hiddenDepth: number;
  // One entry per open cell, so a cell nested inside does not reset the one around it.
  cellHasText: boolean[];
  cellIndents: string[];
  preDepth: number;
  visibleText: number;
  scripts: OpenScript[];
  table: TableState;
};

const isHidden = (state: Collector): boolean => state.hiddenDepth > 0;

const push = (state: Collector, text: string): void => {
  if (!isHidden(state)) state.parts.push(text);
};

// A cell separator is shown like text, so a row of empty cells still ends its line.
const pushTablePart = (state: Collector, part: string): void => {
  push(state, part);
  const cell = state.cellHasText.length - 1;
  if (!isHidden(state) && part.trim().length > 0 && cell >= 0) state.cellHasText[cell] = true;
};

// A row is one line, but a second paragraph inside one cell is a line of its own.
// A nested table's rows are its own lines, so only a cell's own later lines keep its column.
const blockBreak = (state: Collector, name: string): string => {
  if (state.cellHasText.at(-1) === false) return " ";
  return ROW_TAGS.has(name) ? "\n" : `\n${state.cellIndents.at(-1) ?? ""}`;
};

const breakFor = (state: Collector, name: string): string =>
  name === "br" && state.options.lineBreak === "space" ? " " : blockBreak(state, name);

const onOpen = (state: Collector, name: string, attributes: Record<string, string>): void => {
  const hidden = hides(name, attributes);
  state.open.push(hidden);
  if (hidden) state.hiddenDepth += 1;
  if (name === "pre") state.preDepth += 1;
  openScript(state, name);
  markCheckbox(state, name, attributes);
  if (TABLE_SCOPES.has(name)) openTable(state.table);
  endGroup(state, name);
  if (name === "tr") openRow(state.table, isHidden(state));
  if (CELL_TAGS.has(name)) {
    pushTablePart(state, openCell(state.table, isHidden(state), attributes));
    state.cellHasText.push(false);
    state.cellIndents.push(cellIndent(state.table, isHidden(state)));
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

// Text seen in a cell nested inside counts for the cell around it too; hidden text never counts.
const closeCellText = (state: Collector): void => {
  state.cellIndents.pop();
  const inner = state.cellHasText.pop();
  const outer = state.cellHasText.length - 1;
  if (inner === true && outer >= 0) state.cellHasText[outer] = true;
};

const closeTableParts = (state: Collector, name: string): void => {
  if (CELL_TAGS.has(name)) pushTablePart(state, closeCell(state.table, isHidden(state)));
  endGroup(state, name);
  if (name === "tr") pushTablePart(state, closeRow(state.table));
  if (TABLE_SCOPES.has(name)) closeTable(state.table);
};

const onClose = (state: Collector, name: string): void => {
  closeScript(state, name);
  closeTableParts(state, name);
  const wasHidden = isHidden(state);
  if (state.open.pop() === true) state.hiddenDepth -= 1;
  if (name === "pre") state.preDepth = Math.max(0, state.preDepth - 1);
  if (CELL_TAGS.has(name)) closeCellText(state);
  else if (BLOCK_TAGS.has(name) && name !== "br" && !wasHidden)
    push(state, state.cellHasText.length > 0 ? " " : "\n");
};

// Line breaks in the source are layout, except inside <pre>.
const onText = (state: Collector, text: string): void => {
  if (state.hiddenDepth > 0) return;
  if (text.trim().length > 0) state.visibleText += 1;
  const cell = state.cellHasText.length - 1;
  if (cell >= 0 && text.trim().length > 0) state.cellHasText[cell] = true;
  if (state.preDepth > 0 && cell < 0) state.parts.push(text);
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
  cellHasText: [],
  cellIndents: [],
  preDepth: 0,
  visibleText: 0,
  scripts: [],
  table: newTableState(),
});

// One line per block element, so each paragraph, heading, list item and table row stays apart.
export const htmlToText = (html: string, options: Partial<HtmlTextOptions> = {}): string => {
  const state = newCollector({ ...HTML_DEFAULTS, ...options });
  walkHtml(html, {
    onOpen: (name, attributes) => onOpen(state, name, attributes),
    onClose: (name) => onClose(state, name),
    onText: (text) => onText(state, text),
  });
  return collapseLines(state.parts.join(""));
};
