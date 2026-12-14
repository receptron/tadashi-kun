import { Parser } from "htmlparser2";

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
  "figcaption",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "table",
  "tr",
  "ul",
]);
const CELL_TAGS = new Set(["td", "th"]);
// rt and rp hold a ruby reading, not the rule.
const HIDDEN_TAGS = new Set(["script", "style", "template", "noscript", "title", "rt", "rp"]);
// Everything else that may sit in <head>; any other element starts the body, tag or no tag.
const HEAD_TAGS = new Set(["head", "html", "meta", "link", "base", ...HIDDEN_TAGS]);

// 10<sup>2</sup> is not 102; a mark keeps the two amounts apart.
const SCRIPT_MARKS = new Map([
  ["sup", "^"],
  ["sub", "_"],
]);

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
  cellDepth: number;
  cellHasText: boolean;
  preDepth: number;
  inHead: boolean;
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

const hides = (name: string, attributes: Record<string, string>): boolean =>
  HIDDEN_TAGS.has(name) || "hidden" in attributes || attributes["aria-hidden"] === "true";

const onOpen = (state: Collector, name: string, attributes: Record<string, string>): void => {
  if (name === "head") state.inHead = true;
  else if (!HEAD_TAGS.has(name)) state.inHead = false;
  const hidden = hides(name, attributes);
  state.open.push(hidden);
  if (hidden) state.hiddenDepth += 1;
  if (name === "pre") state.preDepth += 1;
  push(state, SCRIPT_MARKS.get(name) ?? "");
  if (CELL_TAGS.has(name)) {
    push(state, " ");
    state.cellDepth += 1;
    state.cellHasText = false;
  } else if (BLOCK_TAGS.has(name)) push(state, breakFor(state, name));
};

const onClose = (state: Collector, name: string): void => {
  if (name === "head") state.inHead = false;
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
});

// One line per block element, so each paragraph, heading, list item and table row stays apart.
export const htmlToText = (html: string, options: HtmlTextOptions = HTML_DEFAULTS): string => {
  const state = newCollector(options);
  const parser = new Parser(
    {
      onopentag: (name, attributes) => onOpen(state, name, attributes),
      onclosetag: (name) => onClose(state, name),
      ontext: (text) => onText(state, text),
    },
    { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true },
  );
  parser.write(html);
  parser.end();
  return collapseLines(state.parts.join(""));
};
