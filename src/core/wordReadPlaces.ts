import {
  attributeValues,
  MAIN_NAMESPACES,
  MARKUP_COMPATIBILITY,
  walkXmlTree,
  type XmlName,
} from "./wordXmlTree.js";
import { isPlacementText } from "./wordPlacement.js";

export const VML = "urn:schemas-microsoft-com:vml";

// The Word elements whose every child mammoth's body reader reads, after its own reader table.
// A deletion or a move's old place is dropped on purpose, as Word does not show it as text.
export const READS_ALL = new Set([
  ...["body", "footnote", "endnote", "comment", "p", "r", "hyperlink", "tbl", "tr", "tc"],
  ...["customXml", "ins", "moveTo", "smartTag", "object", "drawing", "pict", "txbxContent"],
  ...["sdtContent", "del", "moveFrom"],
]);
// Parents mammoth reads one child of: the first of that name.
const FIRST_ONLY = new Map([
  ["document", "body"],
  ["sdt", "sdtContent"],
]);
// Note and comment parts, whose readers take each entry; notes skip their separator lines.
const NOTE_PARTS = new Map([
  ["footnotes", "footnote"],
  ["endnotes", "endnote"],
  ["comments", "comment"],
]);
const SEPARATORS = new Set(["separator", "continuationSeparator"]);
export const VML_READS_ALL = new Set(["roundrect", "shape", "textbox", "group", "rect"]);
const TEXT_HOLDERS = new Set(["t", "instrText", "delText", "delInstrText"]);

const isMain = (name: XmlName, local: string): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && name.local === local;
const isCompatibility = (name: XmlName, local: string): boolean =>
  name.namespace === MARKUP_COMPATIBILITY && name.local === local;
// mammoth reads both Word namespaces as one, so a strict and a transitional body are the same name.
const keyOf = (name: XmlName): string =>
  MAIN_NAMESPACES.has(name.namespace) ? `{w}${name.local}` : `{${name.namespace}}${name.local}`;

// read: mammoth reads it. unread: mammoth drops it with whatever it holds. choice: Word's own
// branch of alternate content, which the alternate-content check compares with mammoth's.
type Place = "read" | "unread" | "choice";
// A table cell mammoth merges into the one above; it keeps the span and drops what the cell holds.
// A continuation in a table's first row is kept by mammoth, but is refused here all the same.
type Cell = { continues: boolean; holdsContent: boolean };
type Frame = {
  name: XmlName;
  place: Place;
  inParagraph: boolean;
  seen: Set<string>;
  cells: Cell[];
  deleted: boolean;
  // A table row: how many references were collected before it, and whether it is deleted.
  row?: { referencesBefore: number; deleted: boolean };
};
export type StoryRole = "document" | "footnotes" | "endnotes" | "comments";
type Attributes = Record<string, string>;

const isSeparator = (attributes: Attributes): boolean =>
  attributeValues(attributes, "type", MAIN_NAMESPACES).some((type) => SEPARATORS.has(type));

const readsMainChild = (parent: Frame, child: XmlName, attributes: Attributes): boolean => {
  const local = parent.name.local;
  if (READS_ALL.has(local)) return true;
  const only = FIRST_ONLY.get(local);
  if (only !== undefined) return isMain(child, only) && !parent.seen.has(keyOf(child));
  const note = NOTE_PARTS.get(local);
  if (note === undefined || !isMain(child, note)) return false;
  return local === "comments" || !isSeparator(attributes);
};

const readsChild = (parent: Frame, child: XmlName, attributes: Attributes): boolean => {
  const name = parent.name;
  if (MAIN_NAMESPACES.has(name.namespace)) return readsMainChild(parent, child, attributes);
  if (name.namespace === VML) return VML_READS_ALL.has(name.local);
  if (isCompatibility(name, "Fallback")) return true;
  if (!isCompatibility(name, "AlternateContent")) return false;
  return isCompatibility(child, "Fallback") && !parent.seen.has(keyOf(child));
};

// A picture's content is placed by the paragraph around it; outside a paragraph mammoth drops it.
// Each part is read for its role, so a root of another kind is not read at all.
const placeOf = (
  parent: Frame | undefined,
  child: XmlName,
  attributes: Attributes,
  role: StoryRole,
): Place => {
  if (parent === undefined) return isMain(child, role) ? "read" : "unread";
  if (parent.place !== "read") return parent.place;
  if (isCompatibility(parent.name, "AlternateContent") && isCompatibility(child, "Choice"))
    return "choice";
  if (isMain(child, "pict") && !parent.inParagraph) return "unread";
  return readsChild(parent, child, attributes) ? "read" : "unread";
};

const isShownText = (frame: Frame | undefined, text: string): boolean => {
  if (frame === undefined || frame.place === "choice" || text.trim() === "") return false;
  if (isPlacementText(frame.name, text)) return false;
  return (
    frame.place === "unread" ||
    !TEXT_HOLDERS.has(frame.name.local) ||
    !MAIN_NAMESPACES.has(frame.name.namespace)
  );
};

// Content that is not text: a symbol, and a note's reference, without which its note is not shown.
const MARK_CONTENT = new Set(["sym", "footnoteReference", "endnoteReference"]);
const isMarkContent = (name: XmlName): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && MARK_CONTENT.has(name.local);

const isContinuation = (attributes: Attributes): boolean => {
  const values = attributeValues(attributes, "val", MAIN_NAMESPACES);
  return values.length === 0 || values.some((value) => value === "" || value === "continue");
};

const markMerge = (frames: Frame[], name: XmlName, attributes: Attributes): void => {
  const [cell, properties] = frames.slice(-2);
  if (!isMain(name, "vMerge") || properties === undefined || !isMain(properties.name, "tcPr"))
    return;
  const own = isMain(cell.name, "tc") ? cell.cells.at(-1) : undefined;
  if (own !== undefined && isContinuation(attributes)) own.continues = true;
};

const opened = (frames: Frame[], name: XmlName, attributes: Attributes, role: StoryRole): Frame => {
  const parent = frames.at(-1);
  const cells = parent?.cells ?? [];
  const frame = {
    name,
    place: placeOf(parent, name, attributes, role),
    inParagraph: (parent?.inParagraph ?? false) || isMain(name, "p"),
    seen: new Set<string>(),
    cells: isMain(name, "tc") ? [...cells, { continues: false, holdsContent: false }] : cells,
    deleted: (parent?.deleted ?? false) || isMain(name, "del") || isMain(name, "moveFrom"),
  };
  parent?.seen.add(keyOf(name));
  return frame;
};

// Only a w:t with letters counts, not a deletion's or a field's text; marks count wherever they
// are, so a moved-away or deleted mark still refuses, which is stricter than mammoth.
const isReadContent = (frame: Frame, text: string): boolean =>
  frame.place === "read" && isMain(frame.name, "t") && text.trim() !== "";

const closesDroppedCell = (frame: Frame | undefined): boolean => {
  const cell = frame !== undefined && isMain(frame.name, "tc") ? frame.cells.at(-1) : undefined;
  return cell !== undefined && cell.continues && cell.holdsContent;
};

// mammoth collects the notes to show while reading the document, so a reference in a note or a
// comment points at a note that is never shown; a deleted one is not shown anyway.
const NOTE_REFERENCES = new Set(["footnoteReference", "endnoteReference"]);
const losesMark = (frame: Frame, role: StoryRole): boolean => {
  if (!isMarkContent(frame.name)) return false;
  if (frame.place === "unread") return true;
  const reference = NOTE_REFERENCES.has(frame.name.local);
  return reference && role !== "document" && frame.place === "read" && !frame.deleted;
};

// A note's key joins it to its references: the kind of note and its number.
export type NoteEntry = { key: string | null; holdsContent: boolean };
export type StoryReading = { dropsText: boolean; references: string[]; notes: NoteEntry[] };
type Walk = { frames: Frame[]; found: boolean; noteIds: Set<string>; reading: StoryReading };

const REFERENCE_KINDS = new Map([
  ["footnoteReference", "footnote"],
  ["endnoteReference", "endnote"],
]);
const noteKey = (kind: string, ids: string[]): string | null =>
  ids.length === 1 ? `${kind}:${ids[0]}` : null;

const recordReference = (walk: Walk, frame: Frame, attributes: Attributes, role: StoryRole) => {
  const kind = MAIN_NAMESPACES.has(frame.name.namespace) && REFERENCE_KINDS.get(frame.name.local);
  if (!kind || role !== "document" || frame.place !== "read" || frame.deleted) return;
  const key = noteKey(kind, attributeValues(attributes, "id", MAIN_NAMESPACES));
  if (key !== null) walk.reading.references.push(key);
};

const recordNote = (walk: Walk, frame: Frame, attributes: Attributes, role: StoryRole) => {
  const kind = role === "comments" ? undefined : NOTE_PARTS.get(role);
  const isEntry = kind !== undefined && isMain(frame.name, kind) && walk.frames.length === 1;
  if (!isEntry || frame.place !== "read") return;
  const key = noteKey(kind, attributeValues(attributes, "id", MAIN_NAMESPACES));
  walk.reading.notes.push({ key, holdsContent: false });
};

// Inside a note entry: the frames are the part's root, the entry, then what the entry holds.
// Any text or mark counts, shown or not, so a note nothing refers to is refused unless empty.
const markNoteContent = (walk: Walk): void => {
  const note = walk.frames.length > 2 ? walk.reading.notes.at(-1) : undefined;
  if (note !== undefined) note.holdsContent = true;
};

// mammoth keeps one note per number, the last; an earlier note of the same number is lost.
const repeatsNote = (
  walk: Walk,
  frame: Frame,
  attributes: Attributes,
  role: StoryRole,
): boolean => {
  const entry = NOTE_PARTS.get(role);
  const isEntry = role !== "comments" && entry !== undefined && isMain(frame.name, entry);
  if (!isEntry || walk.frames.length !== 1 || frame.place !== "read") return false;
  const ids = attributeValues(attributes, "id", MAIN_NAMESPACES);
  const repeated = ids.some((id) => walk.noteIds.has(id));
  ids.forEach((id) => walk.noteIds.add(id));
  return repeated;
};

// mammoth skips a deleted row whole, so a reference in it shows no note. Any properties block
// counts, where mammoth reads the first; Word writes one, and the stricter reading refuses more.
const markRow = (walk: Walk, frame: Frame): void => {
  if (isMain(frame.name, "tr"))
    frame.row = { referencesBefore: walk.reading.references.length, deleted: false };
  const [row, properties] = walk.frames.slice(-2);
  const deletesRow = isMain(frame.name, "del") && properties !== undefined;
  if (deletesRow && isMain(properties.name, "trPr") && row.row !== undefined)
    row.row.deleted = true;
};

const closeRow = (walk: Walk, frame: Frame | undefined): void => {
  if (frame?.row?.deleted === true) walk.reading.references.length = frame.row.referencesBefore;
};

const onOpen = (walk: Walk, name: XmlName, attributes: Attributes, role: StoryRole): void => {
  markMerge(walk.frames, name, attributes);
  const frame = opened(walk.frames, name, attributes, role);
  if (losesMark(frame, role) || repeatsNote(walk, frame, attributes, role)) walk.found = true;
  else if (isMarkContent(name)) holdContent(frame);
  recordReference(walk, frame, attributes, role);
  recordNote(walk, frame, attributes, role);
  markRow(walk, frame);
  walk.frames.push(frame);
  if (isMarkContent(name)) markNoteContent(walk);
};

const holdContent = (frame: Frame): void =>
  frame.cells.forEach((cell) => void (cell.holdsContent = true));

// Permits text only where mammoth reads it: in w:t and its kin, inside elements whose children
// mammoth reads. Anything else is refused, as mammoth drops it without a warning. The references
// and notes it returns say which notes mammoth will show; see losesNote.
export const readStory = (part: unknown, role: StoryRole): StoryReading => {
  const reading: StoryReading = { dropsText: false, references: [], notes: [] };
  const walk: Walk = { frames: [], found: false, noteIds: new Set(), reading };
  walkXmlTree(part, {
    onOpen: (name, attributes) => onOpen(walk, name, attributes, role),
    onClose: () => {
      const frame = walk.frames.pop();
      closeRow(walk, frame);
      if (closesDroppedCell(frame)) walk.found = true;
    },
    onText: (text) => {
      const frame = walk.frames.at(-1);
      if (text.trim() !== "") markNoteContent(walk);
      if (isShownText(frame, text)) walk.found = true;
      else if (frame !== undefined && isReadContent(frame, text)) holdContent(frame);
    },
  });
  return { ...reading, dropsText: walk.found };
};

export const dropsStoryText = (part: unknown, role: StoryRole): boolean =>
  readStory(part, role).dropsText;

// mammoth shows a note only where the document refers to it; a note nothing refers to is lost.
export const losesNote = (references: readonly string[], notes: readonly NoteEntry[]): boolean => {
  const referenced = new Set(references);
  return notes.some(
    (note) => note.holdsContent && (note.key === null || !referenced.has(note.key)),
  );
};

export const DROPPED_TEXT_MESSAGE =
  "Word ファイルの内部で、ただし君が読み取れない場所に文字があり、そこの文字が抜けてしまいます。元のファイルを残し、Word で開いて別名で保存し直してから使ってください";
