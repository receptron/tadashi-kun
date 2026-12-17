import { walkHtml } from "./htmlTree.js";
import {
  MAIN_NAMESPACES,
  MARKUP_COMPATIBILITY,
  walkXmlTree,
  xmlName,
  type XmlName,
} from "./wordXmlTree.js";
import {
  alternateClose,
  alternateOpen,
  alternateText,
  type AlternateTracker,
} from "./wordAlternates.js";

const WORD_2010_NAMESPACES = new Set(["http://schemas.microsoft.com/office/word/2010/wordml"]);
const VML = "urn:schemas-microsoft-com:vml";
// mammoth reads every value but "0" and "false" as ticked, while Word also accepts "off" for
// unticked; any value outside the ones both read alike is refused rather than guessed.
const READ_ALIKE = new Set(["0", "1", "true", "false", "on"]);

export const CHECKBOX_VALUE_MESSAGE =
  "Word のチェックボックスか、チェックボックスと取り違えられる参照の欄に、チェックの有無を確かに読み取れないものがあります（チェックの値の書き方が珍しい、変更履歴で削除した部分やコメントの中にある、別のチェックボックスを参照している、など）。変更履歴を承諾し、チェックボックスは作り直し、参照の欄は普通の文字に直して保存し直してから使ってください";

export const ALTERNATE_FIELD_MESSAGE =
  "Word ファイルの中に、互換のための書き分け（代替の内容）の中に置かれたフィールドがあり、Word と同じに読めるか確かめられません。そのフィールドを普通の文字に直してから使ってください";

export const FIELDS_TOO_DEEP_MESSAGE =
  "Word ファイルの中のフィールドの入れ子が多すぎて読めません。フィールドを普通の文字に直してから使ってください";

export const CELL_LAYOUT_MESSAGE =
  "Word の表に、マスがまたがる列数や結合の書き方が珍しいマスや、変更履歴で削除・結合したマスがあり、列の位置を保って読めません。変更履歴を承諾し、その表を作り直してから使ってください";

export const ALTERNATE_STRUCTURE_MESSAGE =
  "Word ファイルの中に、互換のための書き分け（代替の内容）で、このツールが読める形（文字の中の図形で、どの書き分けにも図形が一つだけあり、テキストボックスがあれば同じ中身のもの）と違うものか、書き分けの中に脚注や文末脚注の参照があるものがあり、Word と同じに読めるか確かめられません。その部分を普通の文字や表に直してから使ってください";

export const CONTENT_CONTROL_SHAPE_MESSAGE =
  "Word の内容コントロール（入力欄など）に、中身の書き方が珍しいものがあり、Word と同じに読めるか確かめられません。その内容コントロールを作り直してから使ってください";

export const NOTE_REFERENCE_MESSAGE =
  "Word ファイルの中に、同じ脚注や文末脚注を二度以上参照している箇所か、どの注を指すか読み取れない参照があり、注を正しく読めません。注の参照を入れ直してから使ってください";

export const DELETED_MARK_MESSAGE =
  "Word ファイルの中に、段落の区切りを変更履歴で削除したのに、すぐ後に普通の段落が続かない箇所があり、Word と同じに読めるか確かめられません。変更履歴を承諾してから使ってください";
export const MOVED_MARK_MESSAGE =
  "Word ファイルの中に、段落の区切りを変更履歴で移動した箇所があり、Word と同じ段落の並びで読めるか確かめられません。元のファイルをコピーして、コピーで変更履歴を承諾し、Word 形式のまま保存し直してから使ってください";
export const SHIFTED_ROW_MESSAGE =
  "Word の表に、行の先頭のマスを省いた行があり、列の位置を保って読めません。省いた先頭を空のマスで埋めてから使ってください";

export const FIELD_SHAPE_MESSAGE =
  "Word ファイルの中に、普通でない形のフィールドがあり、Word と同じに読めるか確かめられません。そのフィールドを普通の文字に直してから使ってください";

export const LONG_FIELD_MESSAGE =
  "Word ファイルの中に、命令が長すぎるか、空白が続きすぎているフィールド（ページ番号や参照など）があって読めません。そのフィールドを普通の文字に直してから使ってください";

// One field's instruction. mammoth copies a link's target into every run the link covers, and
// searches the instruction with a pattern that is slow on long runs of spaces, so both are capped.
const MAX_INSTRUCTION_CHARS = 2048;
const MAX_SPACE_RUN = 64;
const LONG_SPACE_RUN = new RegExp(`\\s{${MAX_SPACE_RUN + 1}}`);

// Fields open at once. Each field end re-reads the instruction collected since the last field
// start, and mammoth looks through every open field for each run, so this keeps both linear.
const MAX_FIELD_DEPTH = 32;

export type CheckboxTally = { ticked: number; clear: number };

export type CheckboxScanResult = { problem: string | null; tally: CheckboxTally };

type Name = XmlName;
// A state element as the values of its val attribute; empty when it is written without one.
type Box = { kind: "legacy" | "content"; checked?: string[]; default?: string[] };
// mammoth collects a field's instruction in one buffer, emptied at each field start, and turns
// any field whose buffer mentions FORMCHECKBOX into a checkbox when the field ends.
type Field = {
  parsed: boolean;
  box?: Box;
  isCheckbox: boolean;
  separated: boolean;
  story: Frame | undefined;
};
// What a checkbox content control shows beside its box; Word writes one run of one character.
type ContentShown = { runs: number; chars: number };
type Frame = {
  name: Name;
  // On a content control holding a box, and on everything inside its content.
  shown: ContentShown | undefined;
  content: ContentShown | undefined;
  inFieldCharacter: boolean;
  beginsField: boolean;
  box: Box | undefined;
  inBox: boolean;
  skipped: boolean;
  alternate: boolean;
  inProperties: boolean;
  // Below properties or a field character, where mammoth reads no runs or field parts.
  underProperties: boolean;
  // Inside a tracked change's record of how something was before.
  inHistory: boolean;
  // Every element from the part's root down to here is in READ_CHAIN; field parts and alternate
  // text boxes count as read only then.
  readable: boolean;
  // Children met directly inside this element that may appear only once.
  seenOnce: string[];
  // A paragraph whose mark is deleted closed here, and no ordinary paragraph has followed it yet.
  awaitsParagraph: boolean;
  inInstruction: boolean;
  inText: boolean;
};
// What the instruction buffer says, worked out once per change so many field ends stay linear.
type InstructionFacts = { isCheckbox: boolean; plain: boolean };
type CheckboxScan = {
  frames: Frame[];
  fields: Field[];
  instruction: string[];
  instructionChars: number;
  spaceRun: number;
  facts: InstructionFacts | undefined;
  // Fields still in their instruction, and checkbox fields between their start and end.
  unseparated: number;
  openBoxFields: number;
  tally: CheckboxTally;
  noteReferences: Set<string>;
  alternates: AlternateTracker;
  // Paragraphs whose mark is deleted, which mammoth joins to whatever paragraph comes next.
  deletedMarks: WeakSet<Frame>;
  problem: string | null;
  // Shown field code is reported only when no more specific reason is found later in the part.
  fieldCodeProblem: string | null;
};

const refuse = (scan: CheckboxScan, message: string = CHECKBOX_VALUE_MESSAGE): void => {
  scan.problem ??= message;
};
const refuseFieldCode = (scan: CheckboxScan): void => {
  scan.fieldCodeProblem ??= FIELD_SHAPE_MESSAGE;
};

const isMain = (name: Name | undefined, local: string): boolean =>
  name !== undefined && MAIN_NAMESPACES.has(name.namespace) && name.local === local;

const isWord2010 = (name: Name, local: string): boolean =>
  WORD_2010_NAMESPACES.has(name.namespace) && name.local === local;

const isCheckbox = (name: Name): boolean =>
  isMain(name, "checkBox") || isWord2010(name, "checkbox");

const PROPERTIES_NAME = /Pr$|PrChange$/;
const HISTORY_NAME = /PrChange$/;

const isHistory = (name: Name): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && HISTORY_NAME.test(name.local);

// The elements mammoth reads runs inside (body-reader.js); a run anywhere else is skipped by
// mammoth. Deleted and moved-away text is skipped by both mammoth and this scan. A plain run under
// an element mammoth does not know is refused later from mammoth's own warning.
const RUN_PARENTS = new Set([
  "body",
  "p",
  "hyperlink",
  "sdtContent",
  "customXml",
  "ins",
  "moveTo",
  "smartTag",
  "txbxContent",
  "del",
  "moveFrom",
]);

// The ancestors a field's parts and an alternate text box must sit under to count as read; mammoth
// itself reads into a few more (a drawing's inline or anchor, some range marks).
const READ_CHAIN: [string, Set<string>][] = [
  ["main", new Set(["document", "body", "footnotes", "footnote", "endnotes", "endnote"])],
  ["main", new Set(["comments", "comment", "tbl", "tr", "tc", "p", "r", "hyperlink", "sdt"])],
  ["main", new Set(["sdtContent", "customXml", "ins", "moveTo", "smartTag", "txbxContent"])],
  ["main", new Set(["pict", "object", "del", "moveFrom"])],
  [VML, new Set(["shape", "textbox", "roundrect", "group", "rect"])],
  [MARKUP_COMPATIBILITY, new Set(["AlternateContent", "Fallback"])],
];

const isReadChain = (name: Name): boolean =>
  READ_CHAIN.some(
    ([namespace, locals]) =>
      (namespace === "main" ? MAIN_NAMESPACES.has(name.namespace) : name.namespace === namespace) &&
      locals.has(name.local),
  );

const isRunParent = (frame: Frame | undefined): boolean =>
  frame !== undefined &&
  ((MAIN_NAMESPACES.has(frame.name.namespace) && RUN_PARENTS.has(frame.name.local)) ||
    (frame.name.namespace === MARKUP_COMPATIBILITY &&
      (frame.name.local === "Choice" || frame.name.local === "Fallback")));

const isProperties = (name: Name): boolean =>
  MAIN_NAMESPACES.has(name.namespace) &&
  (PROPERTIES_NAME.test(name.local) || name.local === "fldChar");

// mammoth skips deleted and moved-away text.
const isSkipped = (name: Name): boolean => isMain(name, "del") || isMain(name, "moveFrom");

// Word reads the choice it understands and mammoth only the fallback, so neither can be trusted.
const isAlternate = (name: Name): boolean =>
  name.namespace === MARKUP_COMPATIBILITY && name.local === "AlternateContent";

// The namespaces a checkbox state element's value attribute is read from, if it is one.
const valueNamespaces = (name: Name): Set<string> | undefined => {
  if (isMain(name, "checked") || isMain(name, "default")) return MAIN_NAMESPACES;
  return isWord2010(name, "checked") ? WORD_2010_NAMESPACES : undefined;
};

const attributeValues = (
  attributes: Record<string, string>,
  local: string,
  namespaces: Set<string>,
): string[] =>
  Object.entries(attributes).flatMap(([key, value]) => {
    const attribute = xmlName(key);
    return attribute.local === local && namespaces.has(attribute.namespace) ? [value] : [];
  });

const readsTicked = (values: string[]): boolean => {
  const [value] = values;
  return value !== "0" && value !== "false";
};

// As mammoth reads them: a legacy box falls back to its default, a content control does not.
const isTicked = (box: Box): boolean => {
  if (box.kind === "content") return box.checked !== undefined && readsTicked(box.checked);
  const state = box.checked ?? box.default;
  return state !== undefined && readsTicked(state);
};

const count = (scan: CheckboxScan, box: Box): void => {
  if (isTicked(box)) scan.tally.ticked += 1;
  else scan.tally.clear += 1;
};

const HYPERLINK = /^\s*HYPERLINK\s+(\\l\s+)?(?:"(.*)"|([^\\]\S*))/;
const CHECKBOX_FIELD = "FORMCHECKBOX";
// The field name alone, or followed by the one formatting switch Word writes.
const PLAIN_CHECKBOX_FIELD = /^\s*FORMCHECKBOX(?:\s+\\\*\s*MERGEFORMAT)?\s*$/;

const instructionFacts = (scan: CheckboxScan): InstructionFacts => {
  if (scan.facts !== undefined) return scan.facts;
  const instruction = scan.instruction.join("");
  scan.facts = {
    isCheckbox: !HYPERLINK.test(instruction) && instruction.includes(CHECKBOX_FIELD),
    plain: PLAIN_CHECKBOX_FIELD.test(instruction),
  };
  return scan.facts;
};

// Only a field whose whole instruction is FORMCHECKBOX, with its tick stored in the field, is
// read the same by Word and mammoth; anything else that either side takes for a box is refused.
const parseField = (scan: CheckboxScan, field: Field): void => {
  const facts = instructionFacts(scan);
  field.parsed = true;
  field.isCheckbox = facts.isCheckbox;
  const plain = facts.plain && field.box !== undefined;
  if (field.isCheckbox !== plain) refuse(scan);
  if (!field.isCheckbox && field.box !== undefined) refuse(scan);
};

const beginField = (scan: CheckboxScan): void => {
  if (scan.fields.length >= MAX_FIELD_DEPTH) refuse(scan, FIELDS_TOO_DEEP_MESSAGE);
  // A field begun inside a legacy box would reset the instruction the box is read from.
  if (scan.openBoxFields > 0) refuse(scan, FIELD_SHAPE_MESSAGE);
  scan.fields.push({ parsed: false, isCheckbox: false, separated: false, story: storyOf(scan) });
  scan.unseparated += 1;
  scan.instruction = [];
  scan.instructionChars = 0;
  scan.spaceRun = 0;
  scan.facts = undefined;
};

const separateField = (scan: CheckboxScan, field: Field): void => {
  // mammoth reads a second separator as the end of another instruction; Word does not.
  if (field.separated) return refuse(scan, FIELD_SHAPE_MESSAGE);
  field.separated = true;
  scan.unseparated -= 1;
  // mammoth prints a nested field's result even inside the outer instruction; Word does not.
  if (scan.unseparated > 0) refuse(scan, FIELD_SHAPE_MESSAGE);
};

// A box inside another field's instruction is part of that instruction in Word, not text.
const endField = (scan: CheckboxScan, field: Field): void => {
  if (field.box !== undefined) scan.openBoxFields -= 1;
  if (!field.separated) scan.unseparated -= 1;
  if (!field.isCheckbox || field.box === undefined) return;
  if (scan.unseparated > 0) refuse(scan);
  count(scan, field.box);
};

const onFieldCharacter = (scan: CheckboxScan, type: string | undefined): void => {
  if (type === "begin") return beginField(scan);
  if (type !== "end" && type !== "separate") return;
  const field = type === "end" ? scan.fields.pop() : scan.fields.at(-1);
  // Word ignores a separator or end that closes no field; mammoth may pair it with another.
  if (field === undefined) return refuse(scan, FIELD_SHAPE_MESSAGE);
  if (field.story !== storyOf(scan)) refuse(scan, FIELD_SHAPE_MESSAGE);
  if (!field.parsed) parseField(scan, field);
  if (type === "separate") separateField(scan, field);
  else endField(scan, field);
};

// A legacy box hangs off its field's begin character; a content control's off its properties.
const newBox = (
  scan: CheckboxScan,
  element: Name,
  parent?: Frame,
  above?: Frame,
): Box | undefined => {
  if (
    isMain(element, "checkBox") &&
    isMain(parent?.name, "ffData") &&
    above?.beginsField === true
  ) {
    const field = scan.fields.at(-1);
    if (field === undefined || field.parsed || field.box !== undefined) return undefined;
    field.box = { kind: "legacy" };
    scan.openBoxFields += 1;
    return field.box;
  }
  const inProperties = isMain(parent?.name, "sdtPr") && isMain(above?.name, "sdt");
  return isWord2010(element, "checkbox") && inProperties ? { kind: "content" } : undefined;
};

// The first state element of each kind is the one mammoth reads.
const recordState = (
  scan: CheckboxScan,
  element: Name,
  attributes: Record<string, string>,
  parent: Frame | undefined,
): void => {
  const namespaces = valueNamespaces(element);
  if (namespaces === undefined || parent?.inBox !== true) return;
  const values = attributeValues(attributes, "val", namespaces);
  if (values.length > 1 || values.some((value) => !READ_ALIKE.has(value))) refuse(scan);
  const box = parent.box;
  if (box === undefined) return;
  // mammoth reads only the state element of the box's own kind; Word's reading of the other is unknown.
  if ((box.kind === "content") !== isWord2010(element, "checked")) refuse(scan);
  if (element.local === "default") box.default ??= values;
  else box.checked ??= values;
};

const onFieldParts = (
  scan: CheckboxScan,
  element: Name,
  attributes: Record<string, string>,
): void => {
  if (!isMain(element, "fldChar")) return;
  const types = attributeValues(attributes, "fldCharType", MAIN_NAMESPACES);
  if (types.length > 1) refuse(scan);
  onFieldCharacter(scan, types[0]);
};

const fieldCharacterType = (element: Name, attributes: Record<string, string>): string | null =>
  isMain(element, "fldChar")
    ? (attributeValues(attributes, "fldCharType", MAIN_NAMESPACES)[0] ?? null)
    : null;

const placement = (element: Name, parent?: Frame) => ({
  underProperties: parent?.underProperties === true || isProperties(element),
  inHistory: parent?.inHistory === true || isHistory(element),
  readable: (parent === undefined || parent.readable) && isReadChain(element),
});

// Where an element sits: each flag holds for the element and everything inside it.
const enclosing = (element: Name, skipped: boolean, parent?: Frame) => ({
  inFieldCharacter: parent?.inFieldCharacter === true || isMain(element, "fldChar"),
  inBox: parent?.inBox === true || isCheckbox(element),
  alternate: parent?.alternate === true || isAlternate(element),
  inProperties: parent?.inProperties === true || isMain(element, "rPr"),
  ...placement(element, parent),
  inInstruction: !skipped && (parent?.inInstruction === true || isMain(element, "instrText")),
  inText: !skipped && (parent?.inText === true || isMain(element, "t")),
});

const newFrame = (
  scan: CheckboxScan,
  element: Name,
  attributes: Record<string, string>,
  parent?: Frame,
): Frame => {
  const skipped = parent?.skipped === true || isSkipped(element);
  return {
    name: element,
    shown: undefined,
    content: parent?.content ?? (isMain(element, "sdtContent") ? parent?.shown : undefined),
    beginsField: fieldCharacterType(element, attributes) === "begin",
    box: skipped ? undefined : newBox(scan, element, parent, scan.frames.at(-2)),
    skipped,
    seenOnce: [],
    awaitsParagraph: false,
    ...enclosing(element, skipped, parent),
  };
};

// The only parts a checkbox may have beside its box, so that mammoth draws nothing else there.
const RUN_PARTS = [
  "r",
  "rPr",
  "t",
  "bookmarkStart",
  "bookmarkEnd",
  "proofErr",
  "lastRenderedPageBreak",
];
const BOX_FIELD_PARTS = new Set([...RUN_PARTS, "fldChar", "instrText"]);
const CONTENT_PARTS = new Set(RUN_PARTS);

const isPartOf = (parts: Set<string>, element: Name): boolean =>
  MAIN_NAMESPACES.has(element.namespace) && parts.has(element.local);

const FIELD_PARTS = new Set(["fldChar", "instrText"]);

// Word shows nothing before a field's separator, but mammoth prints any text, symbol, break or
// reference there, so only these may open in that span (properties and deleted parts aside).
const FIELD_CODE_PARTS = new Set([
  ...["r", "fldChar", "instrText", "t", "lastRenderedPageBreak", "bookmarkStart", "bookmarkEnd"],
  ...["proofErr", "ins", "moveTo", "smartTag", "customXml"],
]);
const onFieldCodePart = (scan: CheckboxScan, frame: Frame, parent?: Frame): void => {
  if (scan.unseparated === 0 || frame.skipped || frame.inProperties || frame.inFieldCharacter)
    return;
  if (isProperties(frame.name) || (parent !== undefined && isProperties(parent.name))) return;
  // mammoth reads nothing in a namespace it does not know, so only its own elements count.
  const readByMammoth =
    MAIN_NAMESPACES.has(frame.name.namespace) || frame.name.namespace === MARKUP_COMPATIBILITY;
  if (readByMammoth && !isPartOf(FIELD_CODE_PARTS, frame.name)) refuseFieldCode(scan);
};

// mammoth drops a deleted table row whole; its mark sits in the row's properties.
const dropDeletedRow = (scan: CheckboxScan, element: Name, parent?: Frame): void => {
  const row = scan.frames.at(-2);
  if (
    isMain(element, "del") &&
    isMain(parent?.name, "trPr") &&
    isMain(row?.name, "tr") &&
    row !== undefined
  )
    row.skipped = true;
};

// Shapes where Word and mammoth could put a box, or the text beside it, in different places.
const isMisplaced = (scan: CheckboxScan, element: Name, frame: Frame, parent?: Frame): boolean => {
  if (isCheckbox(element) && (frame.skipped || frame.alternate)) return true;
  // Only a box in one of the two shapes is read; any other checkbox element is refused.
  if (isCheckbox(element) && frame.box === undefined) return true;
  // A box's state is read only from its own children; anything wrapped deeper is refused.
  if (parent?.inBox === true && !isCheckbox(parent.name)) return true;
  if (frame.skipped || parent?.inProperties === true || parent?.inFieldCharacter === true)
    return false;
  if (scan.openBoxFields > 0 && !isPartOf(BOX_FIELD_PARTS, element)) return true;
  if (parent?.content === undefined || parent.underProperties) return false;
  return !isPartOf(CONTENT_PARTS, element) && !isBlockPart(element, parent);
};

// Word writes a box placed as a whole paragraph as one paragraph in the control's content.
const isBlockPart = (element: Name, parent: Frame): boolean =>
  (isMain(element, "p") && isMain(parent.name, "sdtContent")) ||
  (isMain(element, "pPr") && isMain(parent.name, "p"));

const NO_COLUMNS = /^0+$/;

// The one place and value form each cell layout element may take; mammoth reads only the first
// of each directly in the properties, parses spans with parseInt, and skips alternate content.
type LayoutForm = { properties: string; owner: string; value: RegExp; valueOptional: boolean };
// A wider span than 1000 columns reads the same as 1000, as a web page caps colspan there.
const LAYOUT_FORMS: Record<string, LayoutForm> = {
  gridSpan: {
    properties: "tcPr",
    owner: "tc",
    value: /^0*(?:[1-9][0-9]{0,2}|1000)$/,
    valueOptional: false,
  },
  vMerge: { properties: "tcPr", owner: "tc", value: /^(restart|continue)$/, valueOptional: true },
};
// mammoth reads no horizontal merge, which Word draws as one wide cell, and no tracked deletion or
// merge of a cell, which Word's final view no longer shows as that cell.
const LAYOUT_NAMES = new Set([...Object.keys(LAYOUT_FORMS), "hMerge", "cellDel", "cellMerge"]);

const isPlainLayout = (form: LayoutForm, values: string[], parent?: Frame): boolean =>
  isMain(parent?.name, form.properties) &&
  values.length <= 1 &&
  (values.length === 1 ? form.value.test(values[0] ?? "") : form.valueOptional);

const onCellLayout = (
  scan: CheckboxScan,
  element: Name,
  attributes: Record<string, string>,
  parent?: Frame,
) => {
  if (!MAIN_NAMESPACES.has(element.namespace) || !LAYOUT_NAMES.has(element.local)) return;
  if (parent?.inHistory === true || isHistory(element)) return;
  const form = LAYOUT_FORMS[element.local];
  const values = attributeValues(attributes, "val", MAIN_NAMESPACES);
  const owner = scan.frames.at(-2);
  const plain =
    form !== undefined && isPlainLayout(form, values, parent) && isMain(owner?.name, form.owner);
  if (!plain || parent === undefined || parent.seenOnce.includes(element.local))
    refuse(scan, CELL_LAYOUT_MESSAGE);
  parent?.seenOnce.push(element.local);
};

// mammoth puts a row's first cell in the first column even when the row starts later (gridBefore).
// One kept in a tracked change describes the row as it was, not as it is shown.
const onShiftedRow = (
  scan: CheckboxScan,
  element: Name,
  attributes: Record<string, string>,
  parent?: Frame,
) => {
  if (!isMain(element, "gridBefore") || parent?.inHistory === true || isHistory(element)) return;
  const values = attributeValues(attributes, "val", MAIN_NAMESPACES);
  if (values.length !== 1 || !NO_COLUMNS.test(values[0] ?? "")) refuse(scan, SHIFTED_ROW_MESSAGE);
};

// mammoth reads field parts only where it reads a run's contents, and Word reads an instruction
// only while its field has not reached its result; anywhere else either may read it as text.
const onFieldPartPlace = (scan: CheckboxScan, element: Name, parent?: Frame): void => {
  // A field part in alternate content is refused with its own message when its frame opens.
  if (!isFieldPart(element) || parent?.alternate === true) return;
  const inRun =
    isMain(parent?.name, "r") && parent?.readable === true && isRunParent(scan.frames.at(-2));
  if (!inRun || parent?.underProperties === true) refuse(scan, FIELD_SHAPE_MESSAGE);
  if (!isMain(element, "instrText") || parent?.skipped === true) return;
  const field = scan.fields.at(-1);
  if (field === undefined || field.separated || field.story !== storyOf(scan))
    refuse(scan, FIELD_SHAPE_MESSAGE);
};

// Both branches are scanned, so a note referred to from alternate content would be counted twice.
const ALTERNATE_STRUCTURE = new Set(["footnoteReference", "endnoteReference"]);
const onAlternateStructure = (scan: CheckboxScan, element: Name, parent?: Frame): void => {
  if (parent?.alternate === true && isPartOf(ALTERNATE_STRUCTURE, element))
    refuse(scan, ALTERNATE_STRUCTURE_MESSAGE);
};

// mammoth reads only a content control's first content; Word writes nothing else beside it.
const CONTENT_CONTROL_CHILDREN = new Set(["sdtPr", "sdtEndPr", "sdtContent"]);
const onContentControlChild = (scan: CheckboxScan, element: Name, parent?: Frame): void => {
  if (parent === undefined || parent.skipped || !isMain(parent.name, "sdt")) return;
  const allowed = isPartOf(CONTENT_CONTROL_CHILDREN, element);
  if (!allowed || parent.seenOnce.includes(element.local))
    refuse(scan, CONTENT_CONTROL_SHAPE_MESSAGE);
  parent.seenOnce.push(element.local);
};

// mammoth shows a note once per reference, so a note referenced twice shows its boxes twice.
const NOTE_REFERENCES = new Set(["footnoteReference", "endnoteReference"]);
const onNoteReference = (
  scan: CheckboxScan,
  element: Name,
  attributes: Record<string, string>,
  parent?: Frame,
): void => {
  if (!isPartOf(NOTE_REFERENCES, element) || parent?.skipped === true) return;
  const ids = attributeValues(attributes, "id", MAIN_NAMESPACES);
  const key = `${element.local} ${ids.join(" ")}`;
  if (ids.length !== 1 || scan.noteReferences.has(key)) refuse(scan, NOTE_REFERENCE_MESSAGE);
  scan.noteReferences.add(key);
};

const onContentPart = (scan: CheckboxScan, frame: Frame, parent?: Frame): void => {
  if (
    parent?.content !== undefined &&
    isMain(frame.name, "p") &&
    isMain(parent.name, "sdtContent")
  ) {
    if (parent.seenOnce.includes("p")) refuse(scan);
    parent.seenOnce.push("p");
  }
  if (frame.box?.kind === "content") {
    const control = scan.frames.at(-2);
    if (control !== undefined) control.shown = { runs: 0, chars: 0 };
  }
  if (parent?.content !== undefined && !frame.skipped && isMain(frame.name, "r"))
    parent.content.runs += 1;
};

const isFieldPart = (element: Name): boolean =>
  FIELD_PARTS.has(element.local) && MAIN_NAMESPACES.has(element.namespace);

const onOpen = (scan: CheckboxScan, element: Name, attributes: Record<string, string>) => {
  const parent = scan.frames.at(-1);
  dropDeletedRow(scan, element, parent);
  onShiftedRow(scan, element, attributes, parent);
  onCellLayout(scan, element, attributes, parent);
  onFieldPartPlace(scan, element, parent);
  onAlternateStructure(scan, element, parent);
  onContentControlChild(scan, element, parent);
  onNoteReference(scan, element, attributes, parent);
  onDeletedMark(scan, element);
  onMovedMark(scan, element);
  onAfterDeletedMark(scan, element, parent);
  const frame = newFrame(scan, element, attributes, parent);
  const parents = [parent?.name, scan.frames.at(-2)?.name];
  alternateOpen(scan.alternates, element, attributes, parents, frame.readable);
  onContentPart(scan, frame, parent);
  if (isMisplaced(scan, element, frame, parent)) refuse(scan);
  onFieldCodePart(scan, frame, parent);
  if (frame.alternate && isFieldPart(element)) refuse(scan, ALTERNATE_FIELD_MESSAGE);
  if (frame.box?.kind === "content" && scan.unseparated > 0) refuse(scan);
  recordState(scan, element, attributes, parent);
  if (!frame.skipped) onFieldParts(scan, element, attributes);
  scan.frames.push(frame);
};

// Word reads each note, comment, cell and text box as its own story; mammoth reads one stream, so a
// field must begin and end in one story.
const STORIES = new Set(["footnote", "endnote", "comment", "tc", "txbxContent", "body"]);
const storyOf = (scan: CheckboxScan): Frame | undefined =>
  scan.frames.filter((frame) => isPartOf(STORIES, frame.name)).at(-1);

const onStoryClose = (scan: CheckboxScan, frame: Frame): void => {
  if (isPartOf(STORIES, frame.name) && scan.fields.some((field) => field.story === frame))
    refuse(scan, FIELD_SHAPE_MESSAGE);
  if (frame.awaitsParagraph) refuse(scan, DELETED_MARK_MESSAGE);
};

const onDeletedMark = (scan: CheckboxScan, element: Name): void => {
  const [properties, paragraphProperties, paragraph] = [-1, -2, -3].map((at) => scan.frames.at(at));
  const isMark =
    isMain(element, "del") &&
    isMain(properties?.name, "rPr") &&
    isMain(paragraphProperties?.name, "pPr") &&
    isMain(paragraph?.name, "p");
  if (isMark && paragraph !== undefined) scan.deletedMarks.add(paragraph);
};

// Word takes a paragraph whose mark was moved away out of the final text, while mammoth keeps it as
// an empty paragraph, so the paragraphs around it would be counted differently.
const onMovedMark = (scan: CheckboxScan, element: Name): void => {
  const [properties, paragraphProperties, paragraph] = [-1, -2, -3].map((at) => scan.frames.at(at));
  const isMark =
    isMain(element, "moveFrom") &&
    isMain(properties?.name, "rPr") &&
    isMain(paragraphProperties?.name, "pPr") &&
    isMain(paragraph?.name, "p");
  if (isMark && properties?.inHistory !== true) refuse(scan, MOVED_MARK_MESSAGE);
};

// mammoth joins a paragraph whose mark is deleted to the next paragraph it reads, wherever that is;
// only a plain next paragraph beside it is where Word joins it too.
const QUIET_SIBLINGS = new Set(["bookmarkStart", "bookmarkEnd", "proofErr"]);
const onAfterDeletedMark = (scan: CheckboxScan, element: Name, parent?: Frame): void => {
  if (parent?.awaitsParagraph !== true || isPartOf(QUIET_SIBLINGS, element)) return;
  if (!isMain(element, "p")) refuse(scan, DELETED_MARK_MESSAGE);
  parent.awaitsParagraph = false;
};

const onClose = (scan: CheckboxScan): void => {
  const frame = scan.frames.pop();
  if (frame === undefined) return;
  const parent = scan.frames.at(-1);
  if (!alternateClose(scan.alternates, frame.name, parent?.name))
    refuse(scan, ALTERNATE_STRUCTURE_MESSAGE);
  onStoryClose(scan, frame);
  if (scan.deletedMarks.has(frame) && parent !== undefined) parent.awaitsParagraph = true;
  if (frame.box?.kind === "content") count(scan, frame.box);
  const shown = frame.shown;
  if (shown !== undefined && (shown.runs > 1 || shown.chars > 1)) refuse(scan);
};

// The run of spaces the instruction ends with once text is added, or more than the limit when
// the text holds a longer run inside it.
const spaceRunAfter = (previous: number, text: string): number => {
  // trim removes exactly the characters \s matches, and in linear time.
  const leading = text.length - text.trimStart().length;
  if (leading === text.length) return previous + leading;
  if (previous + leading > MAX_SPACE_RUN || LONG_SPACE_RUN.test(text)) return MAX_SPACE_RUN + 1;
  return text.length - text.trimEnd().length;
};

// mammoth keeps a box's shown result as text beside the box it draws, so a mark would be doubled.
const onText = (scan: CheckboxScan, text: string): void => {
  const frame = scan.frames.at(-1);
  // Indentation between elements is layout of the file, not text Word shows.
  if (frame?.inText === true || frame?.inInstruction === true || text.trim().length > 0)
    alternateText(scan.alternates, text);
  if (frame?.inInstruction === true) {
    scan.instruction.push(text);
    scan.instructionChars += text.length;
    scan.spaceRun = spaceRunAfter(scan.spaceRun, text);
    if (scan.instructionChars > MAX_INSTRUCTION_CHARS || scan.spaceRun > MAX_SPACE_RUN)
      refuse(scan, LONG_FIELD_MESSAGE);
    scan.facts = undefined;
  }
  if (frame?.inText !== true) return;
  if (text.trim().length > 0 && scan.openBoxFields > 0) refuse(scan);
  // Text between a field's start and its separator is code to Word, but mammoth prints it.
  else if (text.length > 0 && scan.unseparated > 0) refuseFieldCode(scan);
  if (frame.content !== undefined) frame.content.chars += [...text].length;
};

const newScan = (): CheckboxScan => ({
  frames: [],
  fields: [],
  instruction: [],
  instructionChars: 0,
  spaceRun: 0,
  facts: undefined,
  unseparated: 0,
  openBoxFields: 0,
  tally: { ticked: 0, clear: 0 },
  noteReferences: new Set(),
  alternates: [],
  deletedMarks: new WeakSet(),
  problem: null,
  fieldCodeProblem: null,
});

// The checkboxes mammoth will draw from a Word part read by mammoth's own XML reader, and the
// first reason, if any, that Word could show them differently.
export const scanCheckboxes = (part: unknown): CheckboxScanResult => {
  const scan = newScan();
  walkXmlTree(part, {
    onOpen: (name, attributes) => {
      if (scan.problem === null) onOpen(scan, name, attributes);
    },
    onClose: () => {
      if (scan.problem === null) onClose(scan);
    },
    onText: (text) => {
      if (scan.problem === null) onText(scan, text);
    },
  });
  return { problem: scan.problem ?? scan.fieldCodeProblem, tally: scan.tally };
};

const isDrawnCheckbox = (name: string, attributes: Record<string, string>): boolean =>
  name === "input" && (attributes.type ?? "").toLowerCase() === "checkbox";

// The checkboxes mammoth actually drew, to hold against the ones the Word parts declare.
export const drawnCheckboxes = (html: string): CheckboxTally => {
  const tally: CheckboxTally = { ticked: 0, clear: 0 };
  walkHtml(html, {
    onOpen: (name, attributes) => {
      if (!isDrawnCheckbox(name, attributes)) return;
      if ("checked" in attributes) tally.ticked += 1;
      else tally.clear += 1;
    },
    onClose: () => undefined,
    onText: () => undefined,
  });
  return tally;
};

export const addTally = (a: CheckboxTally, b: CheckboxTally): CheckboxTally => ({
  ticked: a.ticked + b.ticked,
  clear: a.clear + b.clear,
});

export const sameTally = (a: CheckboxTally, b: CheckboxTally): boolean =>
  a.ticked === b.ticked && a.clear === b.clear;
