const FENCE = /^\s*(```|~~~)/;
const RULE_LINE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const HEADING = /^\s{0,3}#{1,6}\s+/;
const QUOTE = /^\s*(>\s?)+/;
const BULLET = /^\s*[-*+]\s+/;
const IMAGE = /!\[([^\]]*)\]\([^)]*\)/g;
const LINK = /\[([^\]]*)\]\([^)]*\)/g;
const EMPHASIS = /(\*\*|__|\*|_|~~|`)(\S(?:.*?\S)?)\1/g;
const TRAILING_HASHES = /\s+#+\s*$/;

const inlineText = (line: string): string =>
  line.replace(IMAGE, "$1").replace(LINK, "$1").replace(EMPHASIS, "$2");

const tableRowText = (line: string): string =>
  line
    .split("|")
    .map((cell) => cell.trim())
    .filter((cell) => cell.length > 0)
    .join(" ");

const lineText = (line: string): string => {
  const unquoted = line.replace(QUOTE, "");
  if (unquoted.trimStart().startsWith("|")) return inlineText(tableRowText(unquoted));
  const unmarked = unquoted.replace(HEADING, "").replace(TRAILING_HASHES, "").replace(BULLET, "");
  return inlineText(unmarked).trim();
};

const isLayoutOnly = (line: string): boolean =>
  FENCE.test(line) || RULE_LINE.test(line) || TABLE_DIVIDER.test(line);

// Markdown keeps one block per line already, so only the markup has to go.
export const markdownToText = (markdown: string): string =>
  markdown
    .split(/\r?\n/)
    .filter((line) => !isLayoutOnly(line))
    .map(lineText)
    .join("\n");
