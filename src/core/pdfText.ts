// A line at least this share of the longest line's length reached the right margin, so a line
// break after it is the page layout rather than the author's.
const WRAP_RATIO = 0.8;
const SENTENCE_END = /[。．.！？!?：:）)」』]$/;
const BLOCK_START =
  /^(第\s*[0-9０-９一二三四五六七八九十百千]+\s*条|[0-9０-９]+[.．、)）]|[(（][0-9０-９一二三四五六七八九十]+[)）]|[・•\-－*])/;
const LATIN_END = /[A-Za-z0-9,;]$/;
const LATIN_START = /^[A-Za-z0-9]/;

const lengthOf = (line: string): number => Array.from(line).length;

// Only the physical line just above decides, so a long joined sentence cannot pull in a title.
const continues = (above: string, line: string, fullLength: number): boolean =>
  lengthOf(above) >= WRAP_RATIO * fullLength &&
  !SENTENCE_END.test(above) &&
  !BLOCK_START.test(line);

const separator = (above: string, line: string): string =>
  LATIN_END.test(above) && LATIN_START.test(line) ? " " : "";

const physicalLines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

// Rejoins sentences that a PDF broke at the right margin; short lines (titles) stay on their own.
// This is an estimate from line lengths: a PDF does not record where its author ended a line.
export const joinWrappedLines = (text: string): string => {
  const lines = physicalLines(text);
  const fullLength = lines.reduce((longest, line) => Math.max(longest, lengthOf(line)), 0);
  const joined: string[][] = [];
  lines.forEach((line, index) => {
    const above = lines[index - 1];
    const current = joined.at(-1);
    if (above !== undefined && current !== undefined && continues(above, line, fullLength))
      current.push(separator(above, line), line);
    else joined.push([line]);
  });
  return joined.map((parts) => parts.join("")).join("\n");
};

export type PageContent = {
  textLength: number;
  imageCount: number;
  imageCoverage: number;
  text: string;
};

// A picture over half the page with no more text than a page number is most likely a scan;
// a logo covers less, and a scan with a text layer has more text.
const SCAN_COVERAGE = 0.5;
const PAGE_NUMBER_LENGTH = 4;
const PAGE_NUMBER =
  /^(?:page|p\.?|ページ|頁)?\s*[-–—(（]?\s*[0-9０-９]+\s*[-–—)）]?\s*(?:(?:\/|／|of)\s*[0-9０-９]+)?\s*(?:ページ|頁)?$/i;

const onlyPageNumber = (page: PageContent): boolean =>
  page.textLength <= PAGE_NUMBER_LENGTH || PAGE_NUMBER.test(page.text.trim());

const looksScanned = (page: PageContent): boolean =>
  page.imageCount > 0 &&
  (page.textLength === 0 || (page.imageCoverage >= SCAN_COVERAGE && onlyPageNumber(page)));

// Reading around a scanned page would miss its rules without saying so.
export const scannedPageNumbers = (pages: readonly PageContent[]): number[] =>
  pages.flatMap((page, index) => (looksScanned(page) ? [index + 1] : []));

export const scannedPagesMessage = (pageNumbers: readonly number[]): string =>
  `${pageNumbers.join("・")} ページ目に文字がほとんどなく、画像がほとんどを占めています（紙をスキャンしたページかもしれません）。文字を読み取る機能（OCR）のある道具で文字にしてから使ってください`;

export type FormField = { name: string; value: string | null };

// A value typed into a form field is not part of the page text that gets read.
export const filledFieldNames = (fields: readonly FormField[]): string[] =>
  fields.flatMap((field) =>
    field.value !== null && field.value !== "" && field.value !== "Off" ? [field.name] : [],
  );

export const filledFieldsMessage = (names: readonly string[]): string =>
  `入力欄（${names.join("、")}）に書き込まれた文字は読めません。入力欄を確定した（平らにした）PDF にするか、テキストで保存し直してください`;
