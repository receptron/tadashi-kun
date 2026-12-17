import { joinLinks } from "./wordLinks.js";

// The Word document mammoth reads, made ready for the layout only: what shows nothing is taken
// out, and notes are numbered in the order they are referred to.
type WordNode = { type: string; children?: unknown[] };
type NoteReference = WordNode & { noteType: string; noteId: string };
type Note = WordNode & { noteType: string; noteId: string; body: unknown[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isNode = (value: unknown): value is WordNode & Record<string, unknown> =>
  isRecord(value) && typeof value.type === "string";

const hasNoteKey = (value: unknown): value is WordNode & { noteType: string; noteId: string } =>
  isNode(value) && typeof value.noteType === "string" && typeof value.noteId === "string";

const isNoteReference = (value: unknown): value is NoteReference =>
  hasNoteKey(value) && value.type === "noteReference";

const isNote = (value: unknown): value is Note =>
  hasNoteKey(value) && value.type === "note" && "body" in value && Array.isArray(value.body);

const noteKey = (note: { noteType: string; noteId: string }): string =>
  `${note.noteType}:${note.noteId}`;

// A bookmark is an anchor with nothing in it; left in, it splits a link or parts two tables.
const withoutBookmarks = (node: unknown): unknown => {
  if (!isNode(node) || !Array.isArray(node.children)) return node;
  const kept = node.children.filter((child) => !(isNode(child) && child.type === "bookmarkStart"));
  return { ...node, children: kept.map(withoutBookmarks) };
};

// A link inside the document names a bookmark Word never shows; only which one it is counts.
type Anchors = ReadonlyMap<string, string>;

const bookmarkNames = (node: unknown, names: Map<string, string>): Map<string, string> => {
  if (isNode(node) && node.type === "bookmarkStart" && typeof node.name === "string")
    if (!names.has(node.name)) names.set(node.name, `bookmark-${names.size + 1}`);
  if (isNode(node) && Array.isArray(node.children))
    node.children.forEach((child) => bookmarkNames(child, names));
  return names;
};

const withNumberedAnchors = (node: unknown, anchors: Anchors): unknown => {
  if (!isNode(node)) return node;
  const anchor =
    node.type === "hyperlink" && typeof node.anchor === "string"
      ? anchors.get(node.anchor)
      : undefined;
  const renamed = anchor === undefined ? node : { ...node, anchor };
  if (!Array.isArray(renamed.children)) return renamed;
  return {
    ...renamed,
    children: renamed.children.map((child) => withNumberedAnchors(child, anchors)),
  };
};

const prepare = (node: unknown, anchors: Anchors): unknown =>
  joinLinks(withoutBookmarks(withNumberedAnchors(node, anchors)));

// Word's own note numbers are internal; the reader sees only their order.
type NoteOrder = { numbers: Map<string, string>; counts: Map<string, number> };

const referenceOrder = (node: unknown, order: NoteOrder): Map<string, string> => {
  if (isNoteReference(node) && !order.numbers.has(noteKey(node))) {
    const count = (order.counts.get(node.noteType) ?? 0) + 1;
    order.counts.set(node.noteType, count);
    order.numbers.set(noteKey(node), String(count));
  }
  if (isNode(node) && Array.isArray(node.children))
    node.children.forEach((child) => referenceOrder(child, order));
  return order.numbers;
};

const renumber = (node: unknown, order: Map<string, string>): unknown => {
  if (isNoteReference(node)) return { ...node, noteId: order.get(noteKey(node)) ?? node.noteId };
  if (!isNode(node) || !Array.isArray(node.children)) return node;
  return { ...node, children: node.children.map((child) => renumber(child, order)) };
};

export const storedNotes = (document: unknown): Note[] => {
  if (!isRecord(document)) return [];
  const notes = document.notes;
  if (!isRecord(notes) || !isRecord(notes._notes)) return [];
  return Object.values(notes._notes).filter(isNote);
};

const preparedBody = (body: unknown[], anchors: Anchors): unknown[] => {
  const wrapped = prepare({ type: "body", children: body }, anchors);
  return isNode(wrapped) && Array.isArray(wrapped.children) ? wrapped.children : body;
};

const noteResolver = (
  document: Record<string, unknown>,
  order: Map<string, string>,
  anchors: Anchors,
) => {
  const byKey = new Map(
    storedNotes(document).flatMap((note): [string, Note][] => {
      const noteId = order.get(noteKey(note));
      if (noteId === undefined) return [];
      const renumbered = { ...note, noteId, body: preparedBody(note.body, anchors) };
      return [[noteKey(renumbered), renumbered]];
    }),
  );
  return {
    resolve: (reference: unknown): Note | null =>
      isNoteReference(reference) ? (byKey.get(noteKey(reference)) ?? null) : null,
  };
};

export const wordLayoutDocument = (document: unknown): unknown => {
  if (!isNode(document)) return document;
  const order = referenceOrder(document, { numbers: new Map(), counts: new Map() });
  const anchors = storedNotes(document).reduce(
    (names, note) => bookmarkNames({ type: "body", children: note.body }, names),
    bookmarkNames(document, new Map()),
  );
  const prepared = renumber(prepare(document, anchors), order);
  return isNode(prepared)
    ? { ...prepared, notes: noteResolver(document, order, anchors) }
    : prepared;
};
