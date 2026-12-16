import { walkHtml } from "./htmlTree.js";
import { walkXmlTree, xmlName, type XmlName } from "./wordXmlTree.js";

const MAIN_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);
const WORD_2010_NAMESPACES = new Set(["http://schemas.microsoft.com/office/word/2010/wordml"]);
const MARKUP_COMPATIBILITY = "http://schemas.openxmlformats.org/markup-compatibility/2006";
// mammoth reads every value but "0" and "false" as ticked, while Word also accepts "off" for
// unticked; any value outside the ones both read alike is refused rather than guessed.
const READ_ALIKE = new Set(["0", "1", "true", "false", "on"]);

export const CHECKBOX_VALUE_MESSAGE =
  "Word のチェックボックスに、チェックの有無を確かに読み取れないものがあります（チェックの値の書き方が珍しい、変更履歴で削除した部分の中にある、別のチェックボックスを参照している、など）。変更履歴を承諾し、そのチェックボックスを作り直して保存し直してから使ってください";

export const ALTERNATE_FIELD_MESSAGE =
  "Word ファイルの中に、互換のための書き分け（代替の内容）の中に置かれたフィールドがあり、Word と同じに読めるか確かめられません。そのフィールドを普通の文字に直してから使ってください";

export const FIELDS_TOO_DEEP_MESSAGE =
  "Word ファイルの中のフィールドの入れ子が多すぎて読めません。フィールドを普通の文字に直してから使ってください";

export const SHIFTED_MERGE_MESSAGE =
  "Word の表に、行の先頭を省いた行と縦に結合したマスが一緒にあり、列の位置を保って読めません。省いた先頭を空のマスで埋めてから使ってください";

// Instruction text read again at field ends, over a whole part; far beyond any real document,
// so a part built to make the reading slow is refused instead.
const MAX_INSTRUCTION_REREAD_CHARS = 2_000_000;

export type CheckboxTally = { ticked: number; clear: number };

export type CheckboxScanResult = { problem: string | null; tally: CheckboxTally };

type Name = XmlName;
// A state element as the values of its val attribute; empty when it is written without one.
type Box = { kind: "legacy" | "content"; checked?: string[]; default?: string[] };
// mammoth collects a field's instruction in one buffer, emptied at each field start, and turns
// any field whose buffer mentions FORMCHECKBOX into a checkbox when the field ends.
type Field = { parsed: boolean; box?: Box; isCheckbox: boolean; separated: boolean };
type Frame = {
  name: Name;
  beginsField: boolean;
  box: Box | undefined;
  inBox: boolean;
  skipped: boolean;
  alternate: boolean;
  inProperties: boolean;
  inInstruction: boolean;
  inText: boolean;
};
// What the instruction buffer says, worked out once per change so many field ends stay linear.
type InstructionFacts = { isCheckbox: boolean; plain: boolean };
type CheckboxScan = {
  frames: Frame[];
  fields: Field[];
  instruction: string[];
  facts: InstructionFacts | undefined;
  // Fields still in their instruction, and checkbox fields now showing their result.
  unseparated: number;
  openResults: number;
  reread: number;
  // Per open table: a row starting after its first column, and a cell merged down.
  tables: { shiftedRow: boolean; mergedDown: boolean }[];
  tally: CheckboxTally;
  problem: string | null;
};

const refuse = (scan: CheckboxScan, message: string = CHECKBOX_VALUE_MESSAGE): void => {
  scan.problem ??= message;
};

const isMain = (name: Name | undefined, local: string): boolean =>
  name !== undefined && MAIN_NAMESPACES.has(name.namespace) && name.local === local;

const isWord2010 = (name: Name, local: string): boolean =>
  WORD_2010_NAMESPACES.has(name.namespace) && name.local === local;

const isCheckbox = (name: Name): boolean =>
  isMain(name, "checkBox") || isWord2010(name, "checkbox");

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
  scan.reread += instruction.length;
  if (scan.reread > MAX_INSTRUCTION_REREAD_CHARS) refuse(scan, FIELDS_TOO_DEEP_MESSAGE);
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
  scan.fields.push({ parsed: false, isCheckbox: false, separated: false });
  scan.unseparated += 1;
  scan.instruction = [];
  scan.facts = undefined;
};

const separateField = (scan: CheckboxScan, field: Field): void => {
  // mammoth reads a second separator as the end of another instruction; Word does not.
  if (field.separated) return refuse(scan);
  field.separated = true;
  scan.unseparated -= 1;
  if (field.isCheckbox) scan.openResults += 1;
};

// A box inside another field's instruction is part of that instruction in Word, not text.
const endField = (scan: CheckboxScan, field: Field): void => {
  if (field.separated && field.isCheckbox) scan.openResults -= 1;
  if (!field.separated) scan.unseparated -= 1;
  if (!field.isCheckbox || field.box === undefined) return;
  if (scan.unseparated > 0) refuse(scan);
  count(scan, field.box);
};

const onFieldCharacter = (scan: CheckboxScan, type: string | undefined): void => {
  if (type === "begin") return beginField(scan);
  const field = type === "end" ? scan.fields.pop() : scan.fields.at(-1);
  if (field === undefined || (type !== "end" && type !== "separate")) return;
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

const newFrame = (
  scan: CheckboxScan,
  element: Name,
  attributes: Record<string, string>,
  parent?: Frame,
): Frame => {
  const skipped = parent?.skipped === true || isSkipped(element);
  return {
    name: element,
    beginsField: fieldCharacterType(element, attributes) === "begin",
    box: skipped ? undefined : newBox(scan, element, parent, scan.frames.at(-2)),
    inBox: parent?.inBox === true || isCheckbox(element),
    skipped,
    alternate: parent?.alternate === true || isAlternate(element),
    inProperties: parent?.inProperties === true || isMain(element, "rPr"),
    inInstruction: !skipped && (parent?.inInstruction === true || isMain(element, "instrText")),
    inText: !skipped && (parent?.inText === true || isMain(element, "t")),
  };
};

// The only parts a checkbox field's result may hold, so that mammoth draws nothing beside the box.
const EMPTY_RESULT_PARTS = new Set([
  "r",
  "rPr",
  "t",
  "fldChar",
  "bookmarkStart",
  "bookmarkEnd",
  "proofErr",
  "lastRenderedPageBreak",
]);

const FIELD_PARTS = new Set(["fldChar", "instrText"]);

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
  const inResult = scan.openResults > 0 && !frame.skipped && parent?.inProperties !== true;
  return (
    inResult && !(MAIN_NAMESPACES.has(element.namespace) && EMPTY_RESULT_PARTS.has(element.local))
  );
};

// mammoth counts a row's cells from its first column, so a row that starts later (gridBefore)
// moves every cell merged down into it.
const onTablePart = (scan: CheckboxScan, element: Name, attributes: Record<string, string>) => {
  if (isMain(element, "tbl")) scan.tables.push({ shiftedRow: false, mergedDown: false });
  const table = scan.tables.at(-1);
  if (table === undefined) return;
  const [skippedColumns] = attributeValues(attributes, "val", MAIN_NAMESPACES);
  if (isMain(element, "gridBefore") && skippedColumns !== "0") table.shiftedRow = true;
  if (isMain(element, "vMerge")) table.mergedDown = true;
};

const closeTable = (scan: CheckboxScan): void => {
  const table = scan.tables.pop();
  if (table?.shiftedRow === true && table.mergedDown) refuse(scan, SHIFTED_MERGE_MESSAGE);
};

const isFieldPart = (element: Name): boolean =>
  FIELD_PARTS.has(element.local) && MAIN_NAMESPACES.has(element.namespace);

const onOpen = (scan: CheckboxScan, element: Name, attributes: Record<string, string>) => {
  const parent = scan.frames.at(-1);
  dropDeletedRow(scan, element, parent);
  onTablePart(scan, element, attributes);
  const frame = newFrame(scan, element, attributes, parent);
  if (isMisplaced(scan, element, frame, parent)) refuse(scan);
  if (frame.alternate && isFieldPart(element)) refuse(scan, ALTERNATE_FIELD_MESSAGE);
  if (frame.box?.kind === "content" && scan.unseparated > 0) refuse(scan);
  recordState(scan, element, attributes, parent);
  if (!frame.skipped) onFieldParts(scan, element, attributes);
  scan.frames.push(frame);
};

const onClose = (scan: CheckboxScan): void => {
  const frame = scan.frames.pop();
  if (frame === undefined) return;
  if (frame.box?.kind === "content") count(scan, frame.box);
  if (isMain(frame.name, "tbl")) closeTable(scan);
};

// mammoth keeps a box's shown result as text beside the box it draws, so a mark would be doubled.
const onText = (scan: CheckboxScan, text: string): void => {
  const frame = scan.frames.at(-1);
  if (frame?.inInstruction === true) {
    scan.instruction.push(text);
    scan.facts = undefined;
  }
  const shown = frame?.inText === true && text.trim().length > 0;
  if (shown && scan.openResults > 0) refuse(scan);
};

const newScan = (): CheckboxScan => ({
  frames: [],
  fields: [],
  instruction: [],
  facts: undefined,
  unseparated: 0,
  openResults: 0,
  reread: 0,
  tables: [],
  tally: { ticked: 0, clear: 0 },
  problem: null,
});

// The checkboxes mammoth will draw from a Word part read by mammoth's own XML reader, and the
// first reason, if any, that Word could show them differently.
export const scanCheckboxes = (part: unknown): CheckboxScanResult => {
  const scan = newScan();
  walkXmlTree(part, {
    onOpen: (name, attributes) => onOpen(scan, name, attributes),
    onClose: () => onClose(scan),
    onText: (text) => onText(scan, text),
  });
  return { problem: scan.problem, tally: scan.tally };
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
