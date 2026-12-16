import { walkHtml } from "./htmlTree.js";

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
// rt and rp hold a ruby reading, not the rule.
const HIDDEN_TAGS = new Set([
  // A browser hides it, and parse5 keeps its content as raw text, in <head> as well.
  "noframes",
  "script",
  "style",
  "template",
  "noscript",
  "title",
  "rt",
  "rp",
  // A drawing shows none of these; its <text> is read like any other text.
  "svg:title",
  "svg:desc",
  "svg:metadata",
  "svg:script",
  "svg:style",
]);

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
};

const HTML_DEFAULTS: HtmlTextOptions = { lineBreak: "newline" };

type Collector = {
  options: HtmlTextOptions;
  parts: string[];
  open: boolean[];
  hiddenDepth: number;
  // One entry per open cell, so a cell nested inside does not reset the one around it.
  cellHasText: boolean[];
  preDepth: number;
  visibleText: number;
  scripts: OpenScript[];
  rowCells: number[];
};

const isHidden = (state: Collector): boolean => state.hiddenDepth > 0;

const push = (state: Collector, text: string): void => {
  if (!isHidden(state)) state.parts.push(text);
};

// A row is one line, but a second paragraph inside one cell is a line of its own.
const blockBreak = (state: Collector): string => (state.cellHasText.at(-1) === false ? " " : "\n");

const breakFor = (state: Collector, name: string): string =>
  name === "br" && state.options.lineBreak === "space" ? " " : blockBreak(state);

const hides = (name: string, attributes: Record<string, string>): boolean =>
  HIDDEN_TAGS.has(name) || "hidden" in attributes || attributes["aria-hidden"] === "true";

const onOpen = (state: Collector, name: string, attributes: Record<string, string>): void => {
  const hidden = hides(name, attributes);
  state.open.push(hidden);
  if (hidden) state.hiddenDepth += 1;
  if (name === "pre") state.preDepth += 1;
  openScript(state, name);
  if (name === "tr") state.rowCells.push(0);
  if (CELL_TAGS.has(name)) {
    push(state, cellSeparator(state));
    state.cellHasText.push(false);
  } else if (BLOCK_TAGS.has(name)) push(state, breakFor(state, name));
};

// Cells are kept apart, empty ones included, so a mark moved to the next column reads differently.
const CELL_SEPARATOR = " | ";

const cellSeparator = (state: Collector): string => {
  const row = state.rowCells.length - 1;
  const before = state.rowCells[row];
  if (before === undefined || isHidden(state)) return " ";
  state.rowCells[row] = before + 1;
  return before > 0 ? CELL_SEPARATOR : " ";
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
  const inner = state.cellHasText.pop();
  const outer = state.cellHasText.length - 1;
  if (inner === true && outer >= 0) state.cellHasText[outer] = true;
};

const onClose = (state: Collector, name: string): void => {
  closeScript(state, name);
  const wasHidden = isHidden(state);
  if (state.open.pop() === true) state.hiddenDepth -= 1;
  if (name === "pre") state.preDepth = Math.max(0, state.preDepth - 1);
  if (name === "tr") state.rowCells.pop();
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
  preDepth: 0,
  visibleText: 0,
  scripts: [],
  rowCells: [],
});

// One line per block element, so each paragraph, heading, list item and table row stays apart.
export const htmlToText = (html: string, options: HtmlTextOptions = HTML_DEFAULTS): string => {
  const state = newCollector(options);
  walkHtml(html, {
    onOpen: (name, attributes) => onOpen(state, name, attributes),
    onClose: (name) => onClose(state, name),
    onText: (text) => onText(state, text),
  });
  return collapseLines(state.parts.join(""));
};
