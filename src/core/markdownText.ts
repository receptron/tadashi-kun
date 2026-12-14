const FENCE = /^(```|~~~)/;
const RULE_LINE = /^([-*_])(?:[ \t]*\1){2,}$/;
const TABLE_DIVIDER = /^\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?$/;
const HEADING = /^#{1,6}(?:[ \t]+|$)/;
const CLOSING_HASHES = /[ \t]+#+$/;
const QUOTE = /^(?:>[ \t]?)+/;
const BULLET = /^[-*+][ \t]+/;
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|~>])/g;
const DESTINATION = String.raw`\((?:[^()\s]|\([^()\s]*\))*\)`;
const IMAGE = new RegExp(String.raw`!\[([^\]]*)\]${DESTINATION}`, "g");
const LINK = new RegExp(String.raw`\[([^\]]*)\]${DESTINATION}`, "g");
const STAR_EMPHASIS = /(\*\*|\*|~~|`)(\S(?:.*?\S)?)\1/g;
// Underscores inside a word are part of a name (USER_ID_A), not emphasis.
const UNDERSCORE_EMPHASIS = /(?<![\p{L}\p{N}_])(__|_)(\S(?:.*?\S)?)\1(?![\p{L}\p{N}_])/gu;
// Private-use characters stand in for escaped marks while the markup is removed.
const PLACEHOLDER_BASE = 0xe000;

const hideEscapes = (line: string): string =>
  line.replace(ESCAPED, (__, mark: string) =>
    String.fromCodePoint(PLACEHOLDER_BASE + (mark.codePointAt(0) ?? 0)),
  );

const restoreEscapes = (line: string): string =>
  line.replace(/[-]/g, (char) =>
    String.fromCodePoint((char.codePointAt(0) ?? PLACEHOLDER_BASE) - PLACEHOLDER_BASE),
  );

const inlineText = (line: string): string =>
  line
    .replace(IMAGE, "$1")
    .replace(LINK, "$1")
    .replace(STAR_EMPHASIS, "$2")
    .replace(UNDERSCORE_EMPHASIS, "$2");

const tableRowText = (line: string): string =>
  line
    .split("|")
    .map((cell) => cell.trim())
    .filter((cell) => cell.length > 0)
    .join(" ");

const blockText = (line: string): string => {
  const unquoted = line.replace(QUOTE, "").trim();
  if (unquoted.startsWith("|")) return tableRowText(unquoted);
  if (HEADING.test(unquoted)) return unquoted.replace(HEADING, "").replace(CLOSING_HASHES, "");
  return unquoted.replace(BULLET, "");
};

const lineText = (line: string): string =>
  restoreEscapes(inlineText(blockText(hideEscapes(line)))).trim();

const isLayoutOnly = (trimmed: string): boolean =>
  RULE_LINE.test(trimmed) || TABLE_DIVIDER.test(trimmed);

type Scan = { lines: string[]; inFence: boolean };

// Fenced content is kept as written; elsewhere only the markup goes.
const scanLine = (scan: Scan, line: string): Scan => {
  const trimmed = line.trim();
  if (FENCE.test(trimmed)) return { lines: scan.lines, inFence: !scan.inFence };
  if (scan.inFence) scan.lines.push(line);
  else if (!isLayoutOnly(trimmed)) scan.lines.push(lineText(line));
  return scan;
};

// Expects one block per line, as the tool's text input does; soft-wrapped paragraphs stay split.
export const markdownToText = (markdown: string): string =>
  markdown.split(/\r?\n/).reduce<Scan>(scanLine, { lines: [], inFence: false }).lines.join("\n");
