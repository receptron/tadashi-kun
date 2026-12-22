// A line at least this share of the longest line's length reached the right margin, so a line
// break after it is the page layout rather than the author's.
const WRAP_RATIO = 0.8;
const SENTENCE_END = /[。．.！？!?：:）)」』]$/;
// A circled number does not start a block: as often as an item, it is a reference that wrapped
// (様式\n①、②を使用しない), and splitting there loses questions; joining keeps every word.
// 「一 」「２ 」 number the items and paragraphs of a law; a half-width 「10 人」 can be a wrapped
// sentence, so only full-width digits count before a space.
const BLOCK_START =
  /^(第\s*[0-9０-９一二三四五六七八九十百千]+\s*条|[0-9０-９]+[.．、)）]|[(（][0-9０-９一二三四五六七八九十]+[)）]|[・•\-－*]|[一二三四五六七八九十百千]+[\s\u3000]|[０-９]+[\s\u3000])/;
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

const FULL_WIDTH_OFFSET = 0xfee0;
const halfWidthDigits = (digits: string): string =>
  digits.replace(/[０-９]/g, (digit) =>
    String.fromCharCode(digit.charCodeAt(0) - FULL_WIDTH_OFFSET),
  );

// What counts as a page number is stated as what is allowed, so a number that fits none of it stays
// as text: an amount or a year at the edge of a page must never be dropped silently.
// How far numbering may run ahead of the pages, for pages cut from a longer PDF; an amount or a year
// runs far ahead. Unnumbered pages before page 1 (a cover) put it behind, which is always allowed.
const MAX_PAGE_SHIFT = 10;
const MIN_WITNESS_PAGES = 2;
const WITNESS_SHARE = 0.5;

type PageLabel = { value: number; total: number | undefined };

const pageLabel = (line: string): PageLabel | undefined => {
  const numbers = PAGE_NUMBER.test(line.trim()) ? (line.match(/[0-9０-９]+/g) ?? []) : [];
  if (numbers.length === 0) return undefined;
  const [value, total] = numbers.map((digits) => Number(halfWidthDigits(digits)));
  return total !== undefined && value > total ? undefined : { value, total };
};

type EdgeNumber = { page: number; line: number; key: string };

const edgeKey = (edge: string, label: PageLabel, page: number): string | undefined => {
  const offset = label.value - page;
  return offset - 1 > MAX_PAGE_SHIFT ? undefined : `${edge}:${offset}:${label.total ?? ""}`;
};

const edgeNumbers = (lines: readonly string[], page: number): EdgeNumber[] => {
  const filled = lines.flatMap((line, index) => (line.trim().length > 0 ? [index] : []));
  const edges: [string, number | undefined][] = [
    ["top", filled[0]],
    ["bottom", filled.at(-1)],
  ];
  return edges.flatMap(([edge, line]) => {
    const label = line === undefined ? undefined : pageLabel(lines[line] ?? "");
    const key = label === undefined ? undefined : edgeKey(edge, label, page);
    return line === undefined || key === undefined ? [] : [{ page, line, key }];
  });
};

// Page numbers count up with the pages at one edge, on most pages; two numbers alone that happen to
// count up are not enough when the document has more pages than that.
const corroborated = (numbers: readonly EdgeNumber[], pageCount: number): EdgeNumber[] =>
  numbers.filter((number) => {
    const witnesses = new Set(
      numbers.filter((other) => other.key === number.key).map((other) => other.page),
    );
    return witnesses.size >= Math.max(MIN_WITNESS_PAGES, WITNESS_SHARE * pageCount);
  });

const withoutPageNumbers = (pages: readonly string[]): string[] => {
  const lines = pages.map((page) => page.split("\n"));
  const dropped = new Set(
    corroborated(lines.flatMap(edgeNumbers), pages.length).map(
      (number) => `${number.page}:${number.line}`,
    ),
  );
  return lines.map((page, pageIndex) =>
    page.filter((_, index) => !dropped.has(`${pageIndex}:${index}`)).join("\n"),
  );
};

// The pages as one text, the way the PDF library merges them, less the page numbers: left in,
// one would join the last sentence of the page before.
export const mergePdfPages = (pages: readonly string[]): string =>
  withoutPageNumbers(pages)
    .join("\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n");

const looksScanned = (page: PageContent): boolean =>
  page.imageCount > 0 &&
  (page.textLength === 0 || (page.imageCoverage >= SCAN_COVERAGE && onlyPageNumber(page)));

// Reading around a scanned page would miss its rules without saying so.
export const scannedPageNumbers = (pages: readonly PageContent[]): number[] =>
  pages.flatMap((page, index) => (looksScanned(page) ? [index + 1] : []));

export const scannedPagesMessage = (pageNumbers: readonly number[]): string =>
  `${pageNumbers.join("・")} ページ目に画像があり、文字がほとんどありません（紙をスキャンしたページかもしれません）。文字を読み取る機能（OCR）のある道具で文字にしてから使ってください`;

export type FormField = { name: string; type: string; value: string | null };

// "Off" means unchecked only for a box or a radio button; typed into a text field it is text.
const UNCHECKED_TYPES = new Set(["checkbox", "radiobutton"]);

const isFilled = (field: FormField): boolean =>
  field.value !== null &&
  field.value !== "" &&
  !(field.value === "Off" && UNCHECKED_TYPES.has(field.type));

// A value typed into a form field is not part of the page text that gets read.
export const filledFieldNames = (fields: readonly FormField[]): string[] =>
  fields.flatMap((field) => (isFilled(field) ? [field.name] : []));

// A text box added in a PDF editor is an annotation, not page text, so it is not read either.
export const freeTextContents = (annotation: unknown): string | null => {
  if (typeof annotation !== "object" || annotation === null) return null;
  if (!("subtype" in annotation) || annotation.subtype !== "FreeText") return null;
  const contents = "contentsObj" in annotation ? annotation.contentsObj : null;
  if (typeof contents !== "object" || contents === null || !("str" in contents)) return null;
  return typeof contents.str === "string" && contents.str.trim() !== "" ? contents.str : null;
};

export const TEXT_BOX_MESSAGE =
  "PDF に後から書き足した文字（テキストボックス）は読めません。書き足した文字を確定した（平らにした）PDF にするか、テキストで保存し直してください";

export const filledFieldsMessage = (names: readonly string[]): string =>
  `入力欄（${names.join("、")}）に書き込まれた文字は読めません。入力欄を確定した（平らにした）PDF にするか、テキストで保存し直してください`;
