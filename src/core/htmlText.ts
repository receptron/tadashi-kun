import { Parser } from "htmlparser2";

const BLOCK_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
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
const HIDDEN_TAGS = new Set(["head", "script", "style", "template", "noscript"]);

type Collector = { parts: string[]; hiddenDepth: number };

const onOpen = (state: Collector, name: string): void => {
  if (HIDDEN_TAGS.has(name)) state.hiddenDepth += 1;
  if (BLOCK_TAGS.has(name)) state.parts.push("\n");
  if (CELL_TAGS.has(name)) state.parts.push(" ");
};

const onClose = (state: Collector, name: string): void => {
  if (HIDDEN_TAGS.has(name)) state.hiddenDepth = Math.max(0, state.hiddenDepth - 1);
  if (BLOCK_TAGS.has(name)) state.parts.push("\n");
};

const collapseLines = (raw: string): string =>
  raw
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");

// One line per block element, so each paragraph, heading, list item and table row stays apart.
export const htmlToText = (html: string): string => {
  const state: Collector = { parts: [], hiddenDepth: 0 };
  const parser = new Parser(
    {
      onopentagname: (name) => onOpen(state, name),
      onclosetag: (name) => onClose(state, name),
      ontext: (text) => {
        if (state.hiddenDepth === 0) state.parts.push(text);
      },
    },
    { decodeEntities: true, lowerCaseTags: true },
  );
  parser.write(html);
  parser.end();
  return collapseLines(state.parts.join(""));
};
