// A line at least this share of the longest line's length reached the right margin, so a line
// break after it is the page layout rather than the author's.
const WRAP_RATIO = 0.8;
const SENTENCE_END = /[。．.！？!?：:）)」』]$/;
const BLOCK_START =
  /^(第\s*[0-9０-９一二三四五六七八九十百千]+\s*条|[0-9０-９]+[.．、)）]|[(（][0-9０-９一二三四五六七八九十]+[)）]|[・•\-－*])/;

const lengthOf = (line: string): number => Array.from(line).length;

const continues = (previous: string, line: string, fullLength: number): boolean =>
  lengthOf(previous) >= WRAP_RATIO * fullLength &&
  !SENTENCE_END.test(previous) &&
  !BLOCK_START.test(line);

const joinInto = (lines: string[], line: string, fullLength: number): string[] => {
  const previous = lines.at(-1);
  if (previous === undefined || !continues(previous, line, fullLength)) return [...lines, line];
  return [...lines.slice(0, -1), `${previous}${line}`];
};

// Rejoins sentences that a PDF broke at the right margin; short lines (titles) stay on their own.
export const joinWrappedLines = (text: string): string => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const fullLength = lines.reduce((longest, line) => Math.max(longest, lengthOf(line)), 0);
  return lines
    .reduce<string[]>((joined, line) => joinInto(joined, line, fullLength), [])
    .join("\n");
};
