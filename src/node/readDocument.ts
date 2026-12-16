import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import mammoth from "mammoth";
import { extractFormFields, extractText, getDocumentProxy, inspectPages } from "unpdf";
import { binaryKind, binaryKindMessage } from "../core/binarySignature.js";
import { decodeText } from "../core/decodeText.js";
import { chooseFormat, type DocumentFormat } from "../core/documentFormat.js";
import { formProblem } from "../core/htmlForms.js";
import { htmlToText } from "../core/htmlText.js";
import { markdownToText } from "../core/markdownText.js";
import {
  filledFieldNames,
  filledFieldsMessage,
  freeTextContents,
  joinWrappedLines,
  scannedPageNumbers,
  scannedPagesMessage,
  TEXT_BOX_MESSAGE,
} from "../core/pdfText.js";
import { CHECKBOX_VALUE_MESSAGE, hasUnreadableCheckbox } from "../core/wordCheckboxes.js";
import { HIDDEN_STYLE_MESSAGE, HIDDEN_TEXT_MESSAGE, hasHiddenText } from "../core/wordHidden.js";
import { droppedElements, droppedElementsMessage } from "../core/wordMessages.js";
import { hasStyledScript, STYLED_SCRIPT_MESSAGE } from "../core/wordStyles.js";
import { type WordPartPaths, wordPartPaths } from "./wordParts.js";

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

// An element name cannot hide behind an entity, so a part without the word holds no checkbox.
const MAY_HOLD_CHECKBOX = /checkbox/i;

// mammoth keeps hidden text, so the parts it reads text from are checked first.
const storyProblem = (xml: string): string | null => {
  if (hasHiddenText(xml)) return HIDDEN_TEXT_MESSAGE;
  const unreadable = MAY_HOLD_CHECKBOX.test(xml) && hasUnreadableCheckbox(xml);
  return unreadable ? CHECKBOX_VALUE_MESSAGE : null;
};

const stylesProblem = (xml: string): string | null => {
  if (hasHiddenText(xml)) return HIDDEN_STYLE_MESSAGE;
  return hasStyledScript(xml) ? STYLED_SCRIPT_MESSAGE : null;
};

type PartCheck = { path: string; problem: (xml: string) => string | null };

const partChecks = (paths: WordPartPaths): PartCheck[] => [
  ...[paths.mainDocument, paths.footnotes, paths.endnotes, paths.comments].map((path) => ({
    path,
    problem: storyProblem,
  })),
  { path: paths.styles, problem: stylesProblem },
];

// One part at a time, so only one part's text is held while it is checked.
const firstWordProblem = async (bytes: Uint8Array): Promise<string | null> => {
  const zip = await JSZip.loadAsync(bytes);
  const checks = partChecks(await wordPartPaths(bytes));
  return checks.reduce<Promise<string | null>>(async (found, check) => {
    const earlier = await found;
    if (earlier !== null) return earlier;
    const xml = await zip.file(check.path)?.async("string");
    return xml === undefined ? null : check.problem(xml);
  }, Promise.resolve(null));
};

// A page or column break separates words as much as a line break does.
const WORD_STYLE_MAP = ["br[type='page'] => br:fresh", "br[type='column'] => br:fresh"];

const webPageText = (html: string): string => {
  const problem = formProblem(html);
  if (problem !== null) throw new Error(problem);
  return htmlToText(html);
};

const docxText = async (bytes: Uint8Array): Promise<string> => {
  const problem = await firstWordProblem(bytes);
  if (problem !== null) throw new Error(problem);
  const { value, messages } = await mammoth.convertToHtml(
    { buffer: Buffer.from(bytes) },
    // A style map embedded in the file could map words to nothing; read the text as written.
    { convertImage: skipImage, includeEmbeddedStyleMap: false, styleMap: WORD_STYLE_MAP },
  );
  const dropped = droppedElements(messages);
  if (dropped.length > 0) throw new Error(droppedElementsMessage(dropped));
  return htmlToText(value, { lineBreak: "space", checkboxes: "mark" });
};

const BINARY_NAMES: Partial<Record<DocumentFormat, string>> = { pdf: "PDF", docx: "Word" };

// A broken or mislabelled file surfaces as a library error; say which format was expected.
const binaryText = async (
  read: () => Promise<string>,
  format: DocumentFormat,
  file: string,
): Promise<string> => {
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
): Promise<string> => {
  if (format === "pdf") return binaryText(() => pdfText(bytes), format, file);
  if (format === "docx") return binaryText(() => docxText(bytes), format, file);
  const text = textOf(bytes, file);
  if (format === "markdown") return markdownToText(text);
  return format === "html" ? webPageText(text) : text;
};

const requireWords = (text: string, format: DocumentFormat, file: string): string => {
  if (format === "text" || text.trim().length > 0) return text;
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

export const readDocumentText = async (file: string): Promise<string> => {
  const choice = chooseFormat(file);
  if (!choice.ok) throw new UnreadableDocument(choice.message);
  await refuseOversized(file);
  const bytes = new Uint8Array(await readFile(file));
  return requireWords(await convert(choice.format, bytes, file), choice.format, file);
};
