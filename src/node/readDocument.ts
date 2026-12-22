import {
  hasTable,
  TABLE_STYLE_NUMBERING_MESSAGE,
  tableStylesNumbered,
} from "../core/wordTableStyleNumbering.js";
import { sentences } from "../core/sentences.js";
import { ATTRIBUTE_TWINS_MESSAGE } from "../core/wordAttributeTwins.js";
import { partHasAttributeTwins } from "./wordAttributeNames.js";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import mammoth from "mammoth";
import { extractFormFields, extractText, getDocumentProxy, inspectPages } from "unpdf";
import { binaryKind, binaryKindMessage } from "../core/binarySignature.js";
import { DocumentProblem } from "../core/documentProblem.js";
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
  mergePdfPages,
  withPageNumberNote,
  scannedPageNumbersKept,
  scannedPagesMessage,
  TEXT_BOX_MESSAGE,
} from "../core/pdfText.js";
import { isUpright, isSquare, pageTextWithoutRuby, type PdfTextRun } from "../core/pdfRuby.js";
import {
  addTally,
  type CheckboxTally,
  drawnCheckboxes,
  sameTally,
  scanCheckboxes,
} from "../core/wordCheckboxes.js";
import { HIDDEN_STYLE_MESSAGE, HIDDEN_TEXT_MESSAGE, hasHiddenText } from "../core/wordHidden.js";
import { hasRowMerge } from "../core/wordMerges.js";
import { hasTouchingTables } from "../core/wordTableJoins.js";
import {
  ALTERNATE_STRUCTURE_MESSAGE,
  CELL_MERGING_MESSAGE,
  CHECKBOX_VALUE_MESSAGE,
  TOUCHING_TABLES_MESSAGE,
  droppedElements,
  droppedElementsMessage,
  losesCellMerging,
} from "../core/wordMessages.js";
import { wordLayoutDocument } from "../core/wordLayoutTree.js";
import { shortDigest } from "../core/sourceChange.js";
import { hasCdataSection } from "../core/xmlCdata.js";
import {
  DROPPED_TEXT_MESSAGE,
  losesNote,
  readStory,
  type NoteEntry,
  type StoryRole,
} from "../core/wordReadPlaces.js";
import { hasRepeatedProperties, REPEATED_PROPERTIES_MESSAGE } from "../core/wordProperties.js";
import { hasRepeatedNumbering, REPEATED_NUMBERING_MESSAGE } from "../core/wordNumberingKeys.js";
import {
  COMPATIBILITY_RULE_MESSAGE,
  hasCompatibilityRule,
  hasSettingsAlternate,
  SETTINGS_ALTERNATE_MESSAGE,
} from "../core/wordSettingsAlternates.js";
import { hasUnreadShapeText, SHAPE_TEXT_MESSAGE } from "../core/wordShapes.js";
import { hasAlternateImageDifference } from "../core/wordAlternateImages.js";
import { scriptReachesText, styleScripts, stylesReachingText } from "../core/wordStyleScripts.js";
import { hasMixedStyleLevels, NUMBERING_STYLE_MESSAGE } from "../core/wordNumberingStyles.js";
import {
  hasNumberingDifference,
  NUMBERING_DIFFERENCE_MESSAGE,
} from "../core/wordNumberingCompare.js";
import {
  EMPTY_NUMBERING,
  type NumberingModel,
  numberingModel,
} from "../core/wordNumberingModel.js";
import {
  defaultsNumbered,
  paragraphNumberings,
  type ParagraphNumbering,
  type StyleEntry,
  styleEntries,
} from "../core/wordStyleNumbering.js";
import { STYLED_SCRIPT_MESSAGE } from "../core/wordStyles.js";
import { hasUnreadTableException, TABLE_EXCEPTION_MESSAGE } from "../core/wordTableExceptions.js";
import {
  readWordPart,
  readWordPartBytes,
  relationshipsPath,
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
      `文字のファイルとして読めません: ${file}（UTF-8 でも Shift_JIS でもありません）。UTF-8 のテキストとして保存し直してから使ってください`,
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

// Scans are judged on the text as read and on the text kept: furigana that is left out must not be
// what makes a scanned page look like text.
const refusePartialPdf = async (pdf: PdfDocument, keptTexts: readonly string[]): Promise<void> => {
  const filled = filledFieldNames(await extractFormFields(pdf));
  if (filled.length > 0) throw new DocumentProblem(filledFieldsMessage(filled));
  if (await hasTextBox(pdf)) throw new DocumentProblem(TEXT_BOX_MESSAGE);
  const { pages } = await inspectPages(pdf);
  const { text } = await extractText(pdf);
  const asRead = pages.map((page, i) => ({ ...page, text: text[i] ?? "" }));
  const scanned = scannedPageNumbersKept(asRead, keptTexts);
  if (scanned.length > 0) throw new DocumentProblem(scannedPagesMessage(scanned));
};

// A text item's transform is [a, b, c, d, x, y].
const TRANSFORM_X = 4;
const TRANSFORM_Y = 5;
const FULL_TURN_DEGREES = 360;

const transformValues = (transform: unknown): number[] =>
  Array.isArray(transform)
    ? transform.map((value: unknown) => (typeof value === "number" ? value : Number.NaN))
    : [];

const pageRuns = async (pdf: PdfDocument, pageNumber: number): Promise<PdfTextRun[]> => {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  // The transforms pdf.js reports leave out the page's own /Rotate.
  const pageUpright = page.rotate % FULL_TURN_DEGREES === 0;
  // Positions are in the page's units; /UserUnit says how many points one is, and the furigana
  // rules are in points.
  const unit = page.userUnit;
  return content.items.flatMap((item) => {
    if (!("str" in item)) return [];
    const transform = transformValues(item.transform);
    return [
      {
        str: item.str,
        x: (transform[TRANSFORM_X] ?? Number.NaN) * unit,
        y: (transform[TRANSFORM_Y] ?? Number.NaN) * unit,
        width: item.width * unit,
        height: item.height * unit,
        hasEOL: item.hasEOL,
        upright: pageUpright && isUpright(item.dir, transform),
        square: isSquare(transform),
      },
    ];
  });
};

// One page at a time, as unpdf's extractText does: reading every page at once only raises the
// memory a long document needs.
const pageTexts = async (pdf: PdfDocument): Promise<string[]> => {
  const pageNumbers = Array.from({ length: pdf.numPages }, (_, index) => index + 1);
  return pageNumbers.reduce<Promise<string[]>>(async (done, pageNumber) => {
    const texts = await done;
    texts.push(pageTextWithoutRuby(await pageRuns(pdf, pageNumber)));
    return texts;
  }, Promise.resolve([]));
};

// pdf.js warns on the console with names taken from the file, past the escaping terminal writer.
const PDF_ERRORS_ONLY = 0;

const pdfText = async (bytes: Uint8Array): Promise<string> => {
  const pdf = await getDocumentProxy(bytes, {
    cMapUrl: CMAP_DIRECTORY,
    cMapPacked: true,
    verbosity: PDF_ERRORS_ONLY,
  });
  try {
    const texts = await pageTexts(pdf);
    await refusePartialPdf(pdf, texts);
    const merged = mergePdfPages(texts);
    return withPageNumberNote(joinWrappedLines(merged.text), merged.pageNumbers);
  } finally {
    await pdf.loadingTask.destroy();
  }
};

// Images carry no rules; reading them would only cost memory.
const skipImage = mammoth.images.imgElement(() => Promise.resolve({ src: "" }));

const NO_CHECKBOXES: CheckboxTally = { ticked: 0, clear: 0 };

// Whether a part has a vertical merge in force, which mammoth can lose, and text mammoth drops
// silently; absent means none.
type PartCheck = {
  problem: string | null;
  checkboxes: CheckboxTally;
  mergesRows?: boolean;
  dropsText?: boolean;
  references?: string[];
  notes?: NoteEntry[];
  unmergedMarks?: string[];
  packageDigests?: string[];
  // Character styles with a script, and the character styles runs with text are given.
  scriptedStyles?: string[];
  textStyles?: string[];
  // What decides each paragraph's numbering: the paragraphs, the styles and the numbering part.
  paragraphNumberings?: ParagraphNumbering[];
  styleEntries?: StyleEntry[];
  defaultsNumbered?: boolean;
  numbering?: NumberingModel;
  // A table style that brings numbering, which mammoth does not read, and whether any story has a table.
  tableStylesNumbered?: boolean;
  hasTable?: boolean;
};

export const CDATA_MESSAGE =
  "Word ファイルの中に、変換の道具が読み飛ばす書き方（CDATA）の文字があって読めません。Word で開いて保存し直してから使ってください";

const ATTRIBUTE_TWINS: PartCheck = { problem: ATTRIBUTE_TWINS_MESSAGE, checkboxes: NO_CHECKBOXES };

const REPEATED_PROPERTIES: PartCheck = {
  problem: REPEATED_PROPERTIES_MESSAGE,
  checkboxes: NO_CHECKBOXES,
};

const TABLE_EXCEPTION_DROPPED: PartCheck = {
  problem: TABLE_EXCEPTION_MESSAGE,
  checkboxes: NO_CHECKBOXES,
};

// mammoth keeps hidden text, so the parts it reads text from are checked first.
const storyCheck =
  (role: StoryRole) =>
  async (xml: string): Promise<PartCheck> => {
    const tree = await readWordTree(xml);
    if (await partHasAttributeTwins(xml)) return ATTRIBUTE_TWINS;
    if (hasCompatibilityRule(tree))
      return { problem: COMPATIBILITY_RULE_MESSAGE, checkboxes: NO_CHECKBOXES };
    if (hasRepeatedProperties(tree)) return REPEATED_PROPERTIES;
    if (hasHiddenText(tree)) return { problem: HIDDEN_TEXT_MESSAGE, checkboxes: NO_CHECKBOXES };
    // mammoth's reader drops CDATA text, which Word reads.
    if (hasCdataSection(xml)) return { problem: CDATA_MESSAGE, checkboxes: NO_CHECKBOXES };
    if (hasUnreadShapeText(tree)) return { problem: SHAPE_TEXT_MESSAGE, checkboxes: NO_CHECKBOXES };
    if (hasUnreadTableException(tree)) return TABLE_EXCEPTION_DROPPED;
    if (hasAlternateImageDifference(tree))
      return { problem: ALTERNATE_STRUCTURE_MESSAGE, checkboxes: NO_CHECKBOXES };
    const { problem, tally, unmergedMarks } = scanCheckboxes(tree);
    const story = readStory(tree, role);
    return {
      problem,
      checkboxes: tally,
      unmergedMarks: unmergedMarks > 0 ? [role] : [],
      mergesRows: hasRowMerge(tree),
      dropsText: story.dropsText,
      references: story.references,
      notes: story.notes,
      textStyles: stylesReachingText(tree),
      paragraphNumberings: role === "comments" ? [] : paragraphNumberings(tree),
      hasTable: role !== "comments" && hasTable(tree),
    };
  };

// mammoth does not show comments, so a box in one would only be counted, never read.
const commentsCheck = async (xml: string): Promise<PartCheck> => {
  const story = await storyCheck("comments")(xml);
  const boxes = story.checkboxes.ticked + story.checkboxes.clear;
  if (story.problem !== null || boxes === 0) return story;
  return { problem: CHECKBOX_VALUE_MESSAGE, checkboxes: NO_CHECKBOXES };
};

const SETTINGS_ALTERNATE: PartCheck = {
  problem: SETTINGS_ALTERNATE_MESSAGE,
  checkboxes: NO_CHECKBOXES,
};

const stylesCheck = async (xml: string): Promise<PartCheck> => {
  const tree = await readWordTree(xml);
  if (await partHasAttributeTwins(xml)) return ATTRIBUTE_TWINS;
  if (hasSettingsAlternate(tree)) return SETTINGS_ALTERNATE;
  if (hasRepeatedProperties(tree)) return REPEATED_PROPERTIES;
  if (hasHiddenText(tree)) return { problem: HIDDEN_STYLE_MESSAGE, checkboxes: NO_CHECKBOXES };
  const scripts = styleScripts(tree);
  const problem = scripts.everywhere ? STYLED_SCRIPT_MESSAGE : null;
  return {
    problem,
    checkboxes: NO_CHECKBOXES,
    scriptedStyles: scripts.characterStyles,
    styleEntries: styleEntries(tree),
    defaultsNumbered: defaultsNumbered(tree),
    tableStylesNumbered: tableStylesNumbered(tree),
  };
};

// mammoth reads list numbering from this part and no text.
const numberingCheck = async (xml: string): Promise<PartCheck> => {
  const tree = await readWordTree(xml);
  if (await partHasAttributeTwins(xml)) return ATTRIBUTE_TWINS;
  if (hasSettingsAlternate(tree)) return SETTINGS_ALTERNATE;
  if (hasRepeatedProperties(tree)) return REPEATED_PROPERTIES;
  if (hasRepeatedNumbering(tree))
    return { problem: REPEATED_NUMBERING_MESSAGE, checkboxes: NO_CHECKBOXES };
  const problem = hasMixedStyleLevels(tree) ? NUMBERING_STYLE_MESSAGE : null;
  return { problem, checkboxes: NO_CHECKBOXES, numbering: numberingModel(tree) };
};

// Comments first, so a box there is named as such before a count elsewhere could balance it.
const partChecks = (paths: WordPartPaths): [string, (xml: string) => Promise<PartCheck>][] => [
  [paths.comments, commentsCheck],
  [paths.mainDocument, storyCheck("document")],
  [paths.footnotes, storyCheck("footnotes")],
  [paths.endnotes, storyCheck("endnotes")],
  [paths.styles, stylesCheck],
  [paths.numbering, numberingCheck],
];

// mammoth also reads these to find the parts, link targets and file types.
const PACKAGE_RELATIONSHIPS = "_rels/.rels";
const CONTENT_TYPES = "[Content_Types].xml";
const metadataPaths = (paths: WordPartPaths): string[] =>
  [paths.mainDocument, paths.footnotes, paths.endnotes, paths.comments].map(relationshipsPath);

const metadataHasTwins = async (zip: JSZip, paths: string[]): Promise<boolean> =>
  paths.reduce<Promise<boolean>>(async (found, path) => {
    const entry = zip.file(path);
    return (
      (await found) || (entry !== null && (await partHasAttributeTwins(await readWordPart(entry))))
    );
  }, Promise.resolve(false));

const either = (first?: boolean, second?: boolean): boolean => first === true || second === true;

const mergeChecks = (earlier: PartCheck, part: PartCheck): PartCheck => ({
  problem: part.problem,
  checkboxes: addTally(earlier.checkboxes, part.checkboxes),
  mergesRows: earlier.mergesRows === true || part.mergesRows === true,
  dropsText: earlier.dropsText === true || part.dropsText === true,
  references: [...(earlier.references ?? []), ...(part.references ?? [])],
  notes: [...(earlier.notes ?? []), ...(part.notes ?? [])],
  scriptedStyles: [...(earlier.scriptedStyles ?? []), ...(part.scriptedStyles ?? [])],
  textStyles: [...(earlier.textStyles ?? []), ...(part.textStyles ?? [])],
  unmergedMarks: [...(earlier.unmergedMarks ?? []), ...(part.unmergedMarks ?? [])],
  paragraphNumberings: [
    ...(earlier.paragraphNumberings ?? []),
    ...(part.paragraphNumberings ?? []),
  ],
  styleEntries: [...(earlier.styleEntries ?? []), ...(part.styleEntries ?? [])],
  defaultsNumbered: earlier.defaultsNumbered === true || part.defaultsNumbered === true,
  tableStylesNumbered: either(earlier.tableStylesNumbered, part.tableStylesNumbered),
  hasTable: either(earlier.hasTable, part.hasTable),
  numbering: part.numbering ?? earlier.numbering ?? EMPTY_NUMBERING,
});

// Word numbers a paragraph from its own numbering and its style; mammoth reads less of both.
const withNumberingDifference = (found: PartCheck): PartCheck => {
  if (found.problem !== null) return found;
  const differs = hasNumberingDifference({
    paragraphs: found.paragraphNumberings ?? [],
    styles: found.styleEntries ?? [],
    numbering: found.numbering ?? EMPTY_NUMBERING,
    defaultsNumbered: found.defaultsNumbered === true,
  });
  return differs ? { ...found, problem: NUMBERING_DIFFERENCE_MESSAGE } : found;
};

const withTableStyleNumbering = (found: PartCheck): PartCheck => {
  const differs = found.tableStylesNumbered === true && found.hasTable === true;
  return found.problem === null && differs
    ? { ...found, problem: TABLE_STYLE_NUMBERING_MESSAGE }
    : found;
};

// mammoth reads a script only from a run's own formatting, so a styled one would read as plain.
const withStyledScripts = (found: PartCheck): PartCheck => {
  const reached = scriptReachesText(found.scriptedStyles ?? [], found.textStyles ?? []);
  return found.problem === null && reached ? { ...found, problem: STYLED_SCRIPT_MESSAGE } : found;
};

// One part at a time, so only one part's text is held while it is checked.
const checkParts = async (zip: JSZip, paths: WordPartPaths): Promise<PartCheck> =>
  partChecks(paths).reduce<Promise<PartCheck>>(
    async (previous, [path, check]) => {
      const earlier = await previous;
      const entry = zip.file(path);
      if (earlier.problem !== null || entry === null) return earlier;
      return mergeChecks(earlier, await check(await readWordPart(entry)));
    },
    Promise.resolve({ problem: null, checkboxes: NO_CHECKBOXES }),
  );

// Every file, not only those mammoth is known to read: what the record misses, a re-ask misses.
const packageDigests = async (zip: JSZip): Promise<string[]> =>
  Object.values(zip.files)
    .filter((entry) => !entry.dir)
    .sort((left, right) => (left.name < right.name ? -1 : 1))
    .reduce<Promise<string[]>>(async (found, entry) => {
      const earlier = await found;
      const bytes = await readWordPartBytes(entry);
      earlier.push(JSON.stringify([entry.name, shortDigest(bytes.toString("latin1"))]));
      return earlier;
    }, Promise.resolve([]));

const checkWordParts = async (bytes: Uint8Array): Promise<PartCheck> => {
  const zip = await JSZip.loadAsync(bytes);
  await refuseHeavyParts(zip);
  if (await metadataHasTwins(zip, [PACKAGE_RELATIONSHIPS, CONTENT_TYPES])) return ATTRIBUTE_TWINS;
  const paths = await wordPartPaths(bytes, zip);
  if (await metadataHasTwins(zip, metadataPaths(paths))) return ATTRIBUTE_TWINS;
  const checked = withTableStyleNumbering(
    withNumberingDifference(withStyledScripts(await checkParts(zip, paths))),
  );
  if (checked.problem !== null || (checked.unmergedMarks ?? []).length === 0) return checked;
  return { ...checked, packageDigests: await packageDigests(zip) };
};

// A page or column break separates words as much as a line break does.
const WORD_STYLE_MAP = ["br[type='page'] => br:fresh", "br[type='column'] => br:fresh"];

// Text and PDF files carry no layout to keep.
export type DocumentReading = { text: string; layout: string | null };

const plainReading = (text: string): DocumentReading => ({ text, layout: null });

const webPageReading = (html: string): HtmlReading => {
  const problem = formProblem(html);
  if (problem !== null) throw new DocumentProblem(problem);
  return htmlToReading(html);
};

const WORD_READING = {
  lineBreak: "space",
  checkboxes: "mark",
  rowGroups: "joined",
  layoutSpaces: "verbatim",
} as const;

// A list paragraph stays its own paragraph, so an empty one before a box still counts.
const LIST_LEVELS = 9;
const listParagraphs = (kind: "ordered" | "unordered"): string[] =>
  Array.from(
    { length: LIST_LEVELS },
    (_, index) => `p:${kind}-list(${index + 1}) => p.${kind}${index + 1}:fresh`,
  );

const LAYOUT_STYLE_MAP = [
  ...WORD_STYLE_MAP,
  ...listParagraphs("ordered"),
  ...listParagraphs("unordered"),
];

const refuseTouchingTables = (document: unknown): unknown => {
  if (hasTouchingTables(document)) throw new DocumentProblem(TOUCHING_TABLES_MESSAGE);
  return document;
};

const wordHtml = (bytes: Uint8Array, forLayout: boolean) =>
  mammoth.convertToHtml(
    { buffer: Buffer.from(bytes) },
    // A style map embedded in the file could map words to nothing; read the text as written.
    {
      convertImage: skipImage,
      includeEmbeddedStyleMap: false,
      styleMap: forLayout ? LAYOUT_STYLE_MAP : WORD_STYLE_MAP,
      ignoreEmptyParagraphs: !forLayout,
      transformDocument: forLayout ? wordLayoutDocument : refuseTouchingTables,
    },
  );

// mammoth drops a deleted-mark paragraph no plain paragraph follows, where Word may still show an
// empty line. Where and as what it shows can depend on any file in the package, so the name and a
// digest of the bytes of each one join the layout.
const withUnmergedMarks = (layout: string, marks: string[], digests: string[]): string =>
  marks.length === 0
    ? layout
    : [layout, `deleted-mark ${JSON.stringify(marks)}`, ...digests].join("\n");

// An empty paragraph in a cell moves the box below it down a line, so the layout keeps it; the
// text leaves it out, as it would add a line of bare separators.
const docxReading = async (bytes: Uint8Array): Promise<HtmlReading> => {
  const {
    problem,
    checkboxes,
    mergesRows,
    dropsText,
    references,
    notes,
    unmergedMarks,
    packageDigests,
  } = await checkWordParts(bytes);
  if (problem !== null) throw new DocumentProblem(problem);
  const { value, messages } = await wordHtml(bytes, false);
  const dropped = droppedElements(messages);
  if (dropped.length > 0) throw new DocumentProblem(droppedElementsMessage(dropped));
  // After mammoth's own warnings, so an element it names keeps the message that names it.
  if (dropsText === true) throw new DocumentProblem(DROPPED_TEXT_MESSAGE);
  if (mergesRows === true && losesCellMerging(messages))
    throw new DocumentProblem(CELL_MERGING_MESSAGE);
  // Any box mammoth drew that the parts do not declare, or the other way round, is a box misread.
  if (!sameTally(checkboxes, drawnCheckboxes(value)))
    throw new DocumentProblem(CHECKBOX_VALUE_MESSAGE);
  // After the box count, so a box in a note nothing refers to keeps the message about boxes.
  if (losesNote(references ?? [], notes ?? [])) throw new DocumentProblem(DROPPED_TEXT_MESSAGE);
  const withEmpty = await wordHtml(bytes, true);
  const { layout } = htmlToReading(withEmpty.value, WORD_READING);
  return {
    text: htmlToReading(value, WORD_READING).text,
    layout: withUnmergedMarks(layout, unmergedMarks ?? [], packageDigests ?? []),
  };
};

const BINARY_NAMES: Partial<Record<DocumentFormat, string>> = { pdf: "PDF", docx: "Word" };

const LIBRARY_FAILURE_ADVICE =
  "ファイル名の末尾（.pdf・.docx）が中身の形式と合っているかを確かめてください。合っているときは、元のアプリで開いて保存し直すと読めることがあります";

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
    const advice = error instanceof DocumentProblem ? "" : `。${LIBRARY_FAILURE_ADVICE}`;
    throw new UnreadableDocument(
      `${BINARY_NAMES[format] ?? format} のファイルとして読めません: ${file}（${reason}）${advice}`,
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
  throw new UnreadableDocument(
    sentences(
      `文章から文字を取り出せませんでした: ${file}${hint}`,
      "文字を選んで写せる形（テキストなど）で保存し直してから使ってください",
    ),
  );
};

const refuseOversized = async (file: string): Promise<void> => {
  const { size } = await stat(file);
  if (size > MAX_DOCUMENT_BYTES)
    throw new UnreadableDocument(
      `文章のファイルが大きすぎます: ${file}（${MAX_DOCUMENT_MEBIBYTES} MiB まで）。必要な部分だけを別のファイルに保存してから使ってください`,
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
