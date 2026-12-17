import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import mammoth from "mammoth";
import { extractFormFields, extractText, getDocumentProxy, inspectPages } from "unpdf";
import { binaryKind, binaryKindMessage } from "../core/binarySignature.js";
import { decodeText } from "../core/decodeText.js";
import { chooseFormat, type DocumentFormat } from "../core/documentFormat.js";
import { formProblem } from "../core/htmlForms.js";
import { htmlToReading, type HtmlReading } from "../core/htmlText.js";
import { markdownToReading } from "../core/markdownText.js";
import {
  filledFieldNames,
  filledFieldsMessage,
  freeTextContents,
  joinWrappedLines,
  scannedPageNumbers,
  scannedPagesMessage,
  TEXT_BOX_MESSAGE,
} from "../core/pdfText.js";
import {
  addTally,
  CHECKBOX_VALUE_MESSAGE,
  type CheckboxTally,
  drawnCheckboxes,
  sameTally,
  scanCheckboxes,
} from "../core/wordCheckboxes.js";
import { HIDDEN_STYLE_MESSAGE, HIDDEN_TEXT_MESSAGE, hasHiddenText } from "../core/wordHidden.js";
import { scanTables, type TableFacts } from "../core/wordMerges.js";
import { definedTableStyles } from "../core/wordTableStyles.js";
import {
  CELL_MERGING_MESSAGE,
  MERGE_ACROSS_TABLES_MESSAGE,
  droppedElements,
  droppedElementsMessage,
  losesCellMerging,
} from "../core/wordMessages.js";
import { wordLayoutDocument } from "../core/wordLayoutTree.js";
import {
  APART_CLASS,
  APART_STYLE_NAME,
  JOINED_CLASS,
  JOINED_STYLE_NAME,
} from "../core/wordTableJoins.js";
import { hasCdataSection } from "../core/xmlCdata.js";
import { hasStyledScript, STYLED_SCRIPT_MESSAGE } from "../core/wordStyles.js";
import {
  readWordPart,
  readWordTree,
  refuseHeavyParts,
  type WordPartPaths,
  wordPartPaths,
} from "./wordParts.js";

// A document the tool understands the format of but cannot use; the message is for the reader.
export class UnreadableDocument extends Error {}

// Far above any set of rules a person writes, and low enough that converting stays quick.
const BYTES_PER_MEBIBYTE = 1024 * 1024;
const MAX_DOCUMENT_MEBIBYTES = 20;
export const MAX_DOCUMENT_BYTES = MAX_DOCUMENT_MEBIBYTES * BYTES_PER_MEBIBYTE;

const textOf = (bytes: Uint8Array, file: string): string => {
  const kind = binaryKind(bytes);
  if (kind !== null) throw new UnreadableDocument(binaryKindMessage(file, kind));
  const text = decodeText(bytes);
  if (text === null)
    throw new UnreadableDocument(
      `文字のファイルとして読めません: ${file}（UTF-8 でも Shift_JIS でもありません）`,
    );
  return text;
};

// Japanese PDFs often name a font they do not embed; these maps turn its glyphs back into text.
// pdf.js wants a trailing "/" even on Windows, so add it after converting to a native path.
const CMAP_DIRECTORY = `${fileURLToPath(new URL("../../vendor/pdfjs-cmaps", import.meta.url))}/`;

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

const hasTextBox = async (pdf: PdfDocument): Promise<boolean> => {
  const pageNumbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
  const annotations = await Promise.all(
    pageNumbers.map(async (pageNumber) => (await pdf.getPage(pageNumber)).getAnnotations()),
  );
  return annotations.flat().some((annotation: unknown) => freeTextContents(annotation) !== null);
};

const refusePartialPdf = async (pdf: PdfDocument): Promise<void> => {
  const filled = filledFieldNames(await extractFormFields(pdf));
  if (filled.length > 0) throw new Error(filledFieldsMessage(filled));
  if (await hasTextBox(pdf)) throw new Error(TEXT_BOX_MESSAGE);
  const { pages } = await inspectPages(pdf);
  const { text } = await extractText(pdf);
  const scanned = scannedPageNumbers(pages.map((page, i) => ({ ...page, text: text[i] ?? "" })));
  if (scanned.length > 0) throw new Error(scannedPagesMessage(scanned));
};

const pdfText = async (bytes: Uint8Array): Promise<string> => {
  const pdf = await getDocumentProxy(bytes, { cMapUrl: CMAP_DIRECTORY, cMapPacked: true });
  try {
    await refusePartialPdf(pdf);
    const { text } = await extractText(pdf, { mergePages: true });
    return joinWrappedLines(text);
  } finally {
    await pdf.loadingTask.destroy();
  }
};

// Images carry no rules; reading them would only cost memory.
const skipImage = mammoth.images.imgElement(() => Promise.resolve({ src: "" }));

const NO_CHECKBOXES: CheckboxTally = { ticked: 0, clear: 0 };

// What the parts' tables say (absent means no table), and the table styles the file defines.
type PartCheck = {
  problem: string | null;
  checkboxes: CheckboxTally;
  tables?: TableFacts;
  tableStyles?: string[];
};

const NO_TABLES: TableFacts = { mergesRows: false, continuesAcrossTables: false, floating: "" };

const addTables = (a: TableFacts = NO_TABLES, b: TableFacts = NO_TABLES): TableFacts => ({
  mergesRows: a.mergesRows || b.mergesRows,
  continuesAcrossTables: a.continuesAcrossTables || b.continuesAcrossTables,
  floating: a.floating + b.floating,
});

export const CDATA_MESSAGE =
  "Word ファイルの中に、変換の道具が読み飛ばす書き方（CDATA）の文字があって読めません。Word で開いて保存し直してから使ってください";

// mammoth keeps hidden text, so the parts it reads text from are checked first.
const storyCheck = async (xml: string): Promise<PartCheck> => {
  if (hasHiddenText(xml)) return { problem: HIDDEN_TEXT_MESSAGE, checkboxes: NO_CHECKBOXES };
  // mammoth's reader drops CDATA text, which Word reads.
  if (hasCdataSection(xml)) return { problem: CDATA_MESSAGE, checkboxes: NO_CHECKBOXES };
  const tree = await readWordTree(xml);
  const { problem, tally } = scanCheckboxes(tree);
  return { problem, checkboxes: tally, tables: scanTables(tree) };
};

// mammoth does not show comments, so a box in one would only be counted, never read.
const commentsCheck = async (xml: string): Promise<PartCheck> => {
  const story = await storyCheck(xml);
  const boxes = story.checkboxes.ticked + story.checkboxes.clear;
  if (story.problem !== null || boxes === 0) return story;
  return { problem: CHECKBOX_VALUE_MESSAGE, checkboxes: NO_CHECKBOXES };
};

const stylesCheck = async (xml: string): Promise<PartCheck> => {
  if (hasHiddenText(xml)) return { problem: HIDDEN_STYLE_MESSAGE, checkboxes: NO_CHECKBOXES };
  const problem = hasStyledScript(xml) ? STYLED_SCRIPT_MESSAGE : null;
  const tableStyles = definedTableStyles(await readWordTree(xml));
  return { problem, checkboxes: NO_CHECKBOXES, tableStyles };
};

// Comments first, so a box there is named as such before a count elsewhere could balance it.
const partChecks = (paths: WordPartPaths): [string, (xml: string) => Promise<PartCheck>][] => [
  [paths.comments, commentsCheck],
  ...[paths.mainDocument, paths.footnotes, paths.endnotes].map(
    (path): [string, (xml: string) => Promise<PartCheck>] => [path, storyCheck],
  ),
  [paths.styles, stylesCheck],
];

// One part at a time, so only one part's text is held while it is checked.
const checkWordParts = async (bytes: Uint8Array): Promise<PartCheck> => {
  const zip = await JSZip.loadAsync(bytes);
  await refuseHeavyParts(zip);
  const checks = partChecks(await wordPartPaths(bytes));
  return checks.reduce<Promise<PartCheck>>(
    async (found, [path, check]) => {
      const earlier = await found;
      const entry = zip.file(path);
      if (earlier.problem !== null || entry === null) return earlier;
      const part = await check(await readWordPart(entry));
      return {
        problem: part.problem,
        checkboxes: addTally(earlier.checkboxes, part.checkboxes),
        tables: addTables(earlier.tables, part.tables),
        tableStyles: [...(earlier.tableStyles ?? []), ...(part.tableStyles ?? [])],
      };
    },
    Promise.resolve({ problem: null, checkboxes: NO_CHECKBOXES }),
  );
};

// A page or column break separates words as much as a line break does.
const WORD_STYLE_MAP = ["br[type='page'] => br:fresh", "br[type='column'] => br:fresh"];

// Text and PDF files carry no layout to keep.
export type DocumentReading = { text: string; layout: string | null };

const plainReading = (text: string): DocumentReading => ({ text, layout: null });

const webPageReading = (html: string): HtmlReading => {
  const problem = formProblem(html);
  if (problem !== null) throw new Error(problem);
  return htmlToReading(html);
};

const WORD_READING = {
  lineBreak: "space",
  checkboxes: "mark",
  rowGroups: "joined",
  layoutSpaces: "verbatim",
  touchingTables: "join",
} as const;

// The text reading leaves tables as they are; only the layout marks where Word starts a new one.
// A list paragraph stays its own paragraph, so an empty one before a box still counts.
const LIST_LEVELS = 9;
const listParagraphs = (kind: "ordered" | "unordered"): string[] =>
  Array.from(
    { length: LIST_LEVELS },
    (_, index) => `p:${kind}-list(${index + 1}) => p.${kind}${index + 1}:fresh`,
  );

const LAYOUT_STYLE_MAP = [
  ...WORD_STYLE_MAP,
  `table[style-name='${APART_STYLE_NAME}'] => table.${APART_CLASS}:fresh`,
  `table[style-name='${JOINED_STYLE_NAME}'] => table.${JOINED_CLASS}:fresh`,
  ...listParagraphs("ordered"),
  ...listParagraphs("unordered"),
];

// The layout reading gets the table styles the file defines; the text reading needs none.
const wordHtml = (bytes: Uint8Array, layoutStyles: ReadonlySet<string> | null) =>
  mammoth.convertToHtml(
    { buffer: Buffer.from(bytes) },
    // A style map embedded in the file could map words to nothing; read the text as written.
    {
      convertImage: skipImage,
      includeEmbeddedStyleMap: false,
      styleMap: layoutStyles === null ? WORD_STYLE_MAP : LAYOUT_STYLE_MAP,
      ignoreEmptyParagraphs: layoutStyles === null,
      transformDocument: (element: unknown) =>
        layoutStyles === null ? element : wordLayoutDocument(element, layoutStyles),
    },
  );

// Which tables sit at a set place on the page, where Word keeps a table apart from the next.
const FLOATING_ENTRY = "#floating";
const withFloating = (layout: string, floating: string): string =>
  floating.includes("f") ? `${layout}\n${FLOATING_ENTRY} ${floating}` : layout;

// An empty paragraph in a cell moves the box below it down a line, so the layout keeps it; the
// text leaves it out, as it would add a line of bare separators.
const docxReading = async (bytes: Uint8Array): Promise<HtmlReading> => {
  const { problem, checkboxes, tables = NO_TABLES, tableStyles } = await checkWordParts(bytes);
  if (problem !== null) throw new Error(problem);
  if (tables.continuesAcrossTables) throw new Error(MERGE_ACROSS_TABLES_MESSAGE);
  const { value, messages } = await wordHtml(bytes, null);
  const dropped = droppedElements(messages);
  if (dropped.length > 0) throw new Error(droppedElementsMessage(dropped));
  if (tables.mergesRows && losesCellMerging(messages)) throw new Error(CELL_MERGING_MESSAGE);
  // Any box mammoth drew that the parts do not declare, or the other way round, is a box misread.
  if (!sameTally(checkboxes, drawnCheckboxes(value))) throw new Error(CHECKBOX_VALUE_MESSAGE);
  const withEmpty = await wordHtml(bytes, new Set(tableStyles));
  const { layout } = htmlToReading(withEmpty.value, WORD_READING);
  return {
    text: htmlToReading(value, WORD_READING).text,
    layout: withFloating(layout, tables.floating),
  };
};

const BINARY_NAMES: Partial<Record<DocumentFormat, string>> = { pdf: "PDF", docx: "Word" };

// A broken or mislabelled file surfaces as a library error; say which format was expected.
const binaryReading = async (
  read: () => Promise<DocumentReading>,
  format: DocumentFormat,
  file: string,
): Promise<DocumentReading> => {
  try {
    return await read();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new UnreadableDocument(
      `${BINARY_NAMES[format] ?? format} のファイルとして読めません: ${file}（${reason}）`,
      { cause: error },
    );
  }
};

const convert = async (
  format: DocumentFormat,
  bytes: Uint8Array,
  file: string,
): Promise<DocumentReading> => {
  if (format === "pdf")
    return binaryReading(async () => plainReading(await pdfText(bytes)), format, file);
  if (format === "docx") return binaryReading(() => docxReading(bytes), format, file);
  const text = textOf(bytes, file);
  if (format === "markdown") return markdownToReading(text);
  return format === "html" ? webPageReading(text) : plainReading(text);
};

const requireWords = (
  reading: DocumentReading,
  format: DocumentFormat,
  file: string,
): DocumentReading => {
  if (format === "text" || reading.text.trim().length > 0) return reading;
  const hint = format === "pdf" ? "（画像だけの PDF かもしれません）" : "";
  throw new UnreadableDocument(`文章から文字を取り出せませんでした: ${file}${hint}`);
};

const refuseOversized = async (file: string): Promise<void> => {
  const { size } = await stat(file);
  if (size > MAX_DOCUMENT_BYTES)
    throw new UnreadableDocument(
      `文章のファイルが大きすぎます: ${file}（${MAX_DOCUMENT_MEBIBYTES} MiB まで）`,
    );
};

export const readDocument = async (file: string): Promise<DocumentReading> => {
  const choice = chooseFormat(file);
  if (!choice.ok) throw new UnreadableDocument(choice.message);
  await refuseOversized(file);
  const bytes = new Uint8Array(await readFile(file));
  return requireWords(await convert(choice.format, bytes, file), choice.format, file);
};

export const readDocumentText = async (file: string): Promise<string> =>
  (await readDocument(file)).text;
