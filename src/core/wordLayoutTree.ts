import { joinLinks } from "./wordLinks.js";
import { markApartTables } from "./wordTableJoins.js";

// The Word document mammoth reads, made ready for the layout only: what shows nothing is taken
// out, touching tables are marked, and notes are numbered in the order they are referred to.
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

const prepare = (node: unknown, defined: ReadonlySet<string>): unknown =>
  markApartTables(joinLinks(withoutBookmarks(node)), defined);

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

const storedNotes = (document: Record<string, unknown>): Note[] => {
  const notes = document.notes;
  if (!isRecord(notes) || !isRecord(notes._notes)) return [];
  return Object.values(notes._notes).filter(isNote);
};

const preparedBody = (body: unknown[], defined: ReadonlySet<string>): unknown[] => {
  const wrapped = prepare({ type: "body", children: body }, defined);
  return isNode(wrapped) && Array.isArray(wrapped.children) ? wrapped.children : body;
};

const noteResolver = (
  document: Record<string, unknown>,
  order: Map<string, string>,
  defined: ReadonlySet<string>,
) => {
  const byKey = new Map(
    storedNotes(document).flatMap((note): [string, Note][] => {
      const noteId = order.get(noteKey(note));
      if (noteId === undefined) return [];
      const renumbered = { ...note, noteId, body: preparedBody(note.body, defined) };
      return [[noteKey(renumbered), renumbered]];
    }),
  );
  return {
    resolve: (reference: unknown): Note | null =>
      isNoteReference(reference) ? (byKey.get(noteKey(reference)) ?? null) : null,
  };
};

// The table styles the file defines decide which touching tables Word joins.
export const wordLayoutDocument = (
  document: unknown,
  defined: ReadonlySet<string> = new Set(),
): unknown => {
  if (!isNode(document)) return document;
  const order = referenceOrder(document, { numbers: new Map(), counts: new Map() });
  const prepared = renumber(prepare(document, defined), order);
  return isNode(prepared)
    ? { ...prepared, notes: noteResolver(document, order, defined) }
    : prepared;
};
