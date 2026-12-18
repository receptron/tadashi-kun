// Reading holds an object per element, attribute, comment and instruction, whatever the bytes.
export const MAX_PART_NODES = 500_000;

// XML starts with markup after an optional byte order mark; images and fonts do not.
const XML_START = /^[\uFEFF \t\r\n]*</;
export const looksLikeXml = (text: string): boolean => XML_START.test(text);

const OPENS_MARKUP = "<";
const CLOSES_ELEMENT = "/";
const GIVES_A_VALUE = "=";

// Markup inside a comment and "=" in text are counted too, so the count errs high.
export const hasMoreNodesThan = (xml: string, max: number): boolean => {
  const seen = { nodes: 0 };
  for (let at = 0; at < xml.length && seen.nodes <= max; at += 1) {
    const character = xml[at];
    const opens = character === OPENS_MARKUP && xml[at + 1] !== CLOSES_ELEMENT;
    if (opens || character === GIVES_A_VALUE) seen.nodes += 1;
  }
  return seen.nodes > max;
};
