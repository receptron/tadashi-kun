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
export const startsBlock = (line: string): boolean => BLOCK_START.test(line);
// Every BLOCK_START alternative begins with one of these characters (or after a space), so text
// starting with anything else cannot begin a block however it is split into pieces.
const BLOCK_FIRST_CHARACTER = /^[\s\u3000第0-9０-９(（・•\-－*一二三四五六七八九十百千]/;
export const mayStartBlock = (text: string): boolean => BLOCK_FIRST_CHARACTER.test(text);
const LATIN_END = /[A-Za-z0-9,;]$/;
const LATIN_START = /^[A-Za-z0-9]/;

const lengthOf = (line: string): number => Array.from(line).length;

// Only the physical line just above decides, so a long joined sentence cannot pull in a title.
const continues = (above: string, line: string, fullLength: number): boolean =>
  lengthOf(above) >= WRAP_RATIO * fullLength && !SENTENCE_END.test(above) && !startsBlock(line);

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

// What counts as a page number is stated as what is allowed. A bare 「1」 can be an amount as well,
// so a line taken as a page number is moved to the end rather than lost (pageNumberNote).
// How far numbering may run ahead of the pages, for pages cut from a longer PDF; an amount or a year
// runs far ahead. Unnumbered pages before page 1 (a cover) put it behind, which is always allowed.
const MAX_PAGE_SHIFT = 10;
const MIN_WITNESS_PAGES = 2;
const WITNESS_SHARE = 0.5;

const canonicalDigits = (digits: string): string =>
  halfWidthDigits(digits).replace(/^0+(?=\d)/, "");
const notGreater = (value: string, total: string): boolean =>
  value.length < total.length || (value.length === total.length && value <= total);

type PageLabel = { value: number; total: string };

// Totals stay digit strings: two long totals that differ must not compare equal.
const pageLabel = (line: string): PageLabel | undefined => {
  const numbers = PAGE_NUMBER.test(line.trim()) ? (line.match(/[0-9０-９]+/g) ?? []) : [];
  const [value, total] = numbers.map(canonicalDigits);
  if (value === undefined) return undefined;
  if (total !== undefined && !notGreater(value, total)) return undefined;
  return { value: Number(value), total: total ?? "" };
};

type EdgeNumber = { page: number; line: number; edge: "top" | "bottom"; key: string };

const edgeKey = (label: PageLabel, page: number): string | undefined => {
  const offset = label.value - page;
  return offset - 1 > MAX_PAGE_SHIFT ? undefined : `${offset}:${label.total}`;
};

const edgeNumbers = (lines: readonly string[], page: number): EdgeNumber[] => {
  const filled = lines.flatMap((line, index) => (line.trim().length > 0 ? [index] : []));
  const edges: ["top" | "bottom", number | undefined][] = [
    ["top", filled[0]],
    ["bottom", filled.at(-1)],
  ];
  return edges.flatMap(([edge, line]) => {
    const label = line === undefined ? undefined : pageLabel(lines[line] ?? "");
    const key = label === undefined ? undefined : edgeKey(label, page);
    return line === undefined || key === undefined
      ? []
      : [{ page, line, edge, key: `${edge}:${key}` }];
  });
};

const pagesByKey = (numbers: readonly EdgeNumber[]): Map<string, Set<number>> =>
  numbers.reduce((pages, number) => {
    pages.set(number.key, (pages.get(number.key) ?? new Set<number>()).add(number.page));
    return pages;
  }, new Map<string, Set<number>>());

// Page numbers count up with the pages at one edge, on most pages. Two series that both qualify at
// one edge mean at least one is text, and nothing tells which, so neither is taken.
const pageNumberKeys = (numbers: readonly EdgeNumber[], pageCount: number): Set<string> => {
  const needed = Math.max(MIN_WITNESS_PAGES, WITNESS_SHARE * pageCount);
  const qualified = [...pagesByKey(numbers)].flatMap(([key, pages]) =>
    pages.size >= needed ? [key] : [],
  );
  const edgeOf = (key: string): string => key.slice(0, key.indexOf(":"));
  return new Set(
    qualified.filter(
      (key) => qualified.filter((other) => edgeOf(other) === edgeOf(key)).length === 1,
    ),
  );
};

export type PageNumberLine = { page: number; edge: "top" | "bottom"; text: string };
export type MergedPdfPages = { text: string; pageNumbers: PageNumberLine[] };

// A page with one line has it at both edges; it is still one line.
const distinctLines = (numbers: readonly EdgeNumber[]): EdgeNumber[] => {
  const seen = new Set<string>();
  return numbers.filter((number) => {
    const at = `${number.page}:${number.line}`;
    const first = !seen.has(at);
    seen.add(at);
    return first;
  });
};

const separatePageNumbers = (
  pages: readonly string[],
): { pages: string[]; pageNumbers: PageNumberLine[] } => {
  const lines = pages.map((page) => page.split("\n"));
  const numbers = lines.flatMap(edgeNumbers);
  const keys = pageNumberKeys(numbers, pages.length);
  const taken = distinctLines(numbers.filter((number) => keys.has(number.key)));
  const at = new Set(taken.map((number) => `${number.page}:${number.line}`));
  return {
    pages: lines.map((page, pageIndex) =>
      page.filter((_, index) => !at.has(`${pageIndex}:${index}`)).join("\n"),
    ),
    pageNumbers: taken.map((number) => ({
      page: number.page + 1,
      edge: number.edge,
      text: (lines[number.page]?.[number.line] ?? "").trim(),
    })),
  };
};

// The pages as one text, the way the PDF library merges them, with the page numbers taken out:
// left in, one would join the last sentence of the page before.
export const mergePdfPages = (pages: readonly string[]): MergedPdfPages => {
  const separated = separatePageNumbers(pages);
  const text = separated.pages
    .join("\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
  return { text, pageNumbers: separated.pageNumbers };
};

const describePageNumber = (line: PageNumberLine): string =>
  `${line.page}ページ目の${line.edge === "top" ? "上" : "下"}「${line.text}」`;

// Kept as the last line with where each came from, so that a number taken for a page number is
// still read, and changing or moving it still counts as a change to the document.
export const withPageNumberNote = (text: string, pageNumbers: readonly PageNumberLine[]): string =>
  pageNumbers.length === 0
    ? text
    : `${text}\n（ページ番号として読んだ行: ${pageNumbers.map(describePageNumber).join("、")}）`;

const looksScanned = (page: PageContent): boolean =>
  page.imageCount > 0 &&
  (page.textLength === 0 || (page.imageCoverage >= SCAN_COVERAGE && onlyPageNumber(page)));

// Reading around a scanned page would miss its rules without saying so.
export const scannedPageNumbers = (pages: readonly PageContent[]): number[] =>
  pages.flatMap((page, index) => (looksScanned(page) ? [index + 1] : []));

// Characters as unpdf's inspectPages counts them.
const countTextCharacters = (text: string): number => Array.from(text.replace(/\s/gu, "")).length;

// Scans are judged on the text as read and again on the text kept, so that furigana left out of
// the text cannot be what makes a scanned page look like text.
export const scannedPageNumbersKept = (
  pages: readonly PageContent[],
  keptTexts: readonly string[],
): number[] => {
  const kept = pages.map((page, index) => {
    const text = keptTexts[index] ?? "";
    return { ...page, text, textLength: countTextCharacters(text) };
  });
  const both = new Set([...scannedPageNumbers(pages), ...scannedPageNumbers(kept)]);
  return [...both].sort((a, b) => a - b);
};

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
