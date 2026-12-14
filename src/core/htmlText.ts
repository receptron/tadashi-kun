import { Parser } from "htmlparser2";

const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "body",
  "br",
  "dd",
  "div",
  "dl",
  "dt",
  "figcaption",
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
  "table",
  "tr",
  "ul",
]);
const CELL_TAGS = new Set(["td", "th"]);
const HIDDEN_TAGS = new Set(["script", "style", "template", "noscript", "title"]);

type Collector = {
  parts: string[];
  hiddenDepth: number;
  cellDepth: number;
  preDepth: number;
  inHead: boolean;
};

const isHidden = (state: Collector): boolean => state.hiddenDepth > 0 || state.inHead;

// Inside a table cell a block only separates words, so a cell never splits its row.
const pushBreak = (state: Collector): void => {
  if (!isHidden(state)) state.parts.push(state.cellDepth > 0 ? " " : "\n");
};

const onOpen = (state: Collector, name: string): void => {
  if (name === "head") state.inHead = true;
  // A page that never closes <head> still starts its content at the first visible block.
  if (BLOCK_TAGS.has(name)) state.inHead = false;
  if (HIDDEN_TAGS.has(name)) state.hiddenDepth += 1;
  if (name === "pre") state.preDepth += 1;
  if (BLOCK_TAGS.has(name)) pushBreak(state);
  if (CELL_TAGS.has(name)) {
    if (!isHidden(state)) state.parts.push(" ");
    state.cellDepth += 1;
  }
};

const onClose = (state: Collector, name: string): void => {
  if (name === "head") state.inHead = false;
  if (HIDDEN_TAGS.has(name)) state.hiddenDepth = Math.max(0, state.hiddenDepth - 1);
  if (name === "pre") state.preDepth = Math.max(0, state.preDepth - 1);
  if (CELL_TAGS.has(name)) state.cellDepth = Math.max(0, state.cellDepth - 1);
  if (BLOCK_TAGS.has(name)) pushBreak(state);
};

// Line breaks in the source are layout, except inside <pre>.
const onText = (state: Collector, text: string): void => {
  if (isHidden(state)) return;
  if (state.preDepth > 0 && state.cellDepth === 0) state.parts.push(text);
  else state.parts.push(text.replace(/\s+/g, " "));
};

const collapseLines = (raw: string): string =>
  raw
    .split("\n")
    .map((line) => line.replace(/[ \t\f\r\u00a0]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");

const newCollector = (): Collector => ({
  parts: [],
  hiddenDepth: 0,
  cellDepth: 0,
  preDepth: 0,
  inHead: false,
});

// One line per block element, so each paragraph, heading, list item and table row stays apart.
export const htmlToText = (html: string): string => {
  const state = newCollector();
  const parser = new Parser(
    {
      onopentagname: (name) => onOpen(state, name),
      onclosetag: (name) => onClose(state, name),
      ontext: (text) => onText(state, text),
    },
    { decodeEntities: true, lowerCaseTags: true },
  );
  parser.write(html);
  parser.end();
  return collapseLines(state.parts.join(""));
};
