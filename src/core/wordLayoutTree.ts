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

// A link is no part of the structure the layout compares, and mammoth keeps or loses one by how
// Word wrote its target, so the layout keeps only what a link holds.
const withoutLinks = (node: unknown): unknown => {
  if (!isNode(node) || !Array.isArray(node.children)) return node;
  const children = node.children
    .map(withoutLinks)
    .flatMap((child) =>
      isNode(child) && child.type === "hyperlink" && Array.isArray(child.children)
        ? child.children
        : [child],
    );
  return { ...node, children };
};

const prepare = (node: unknown): unknown => withoutLinks(withoutBookmarks(node));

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

// mammoth hangs a note's return link on its last paragraph, so an empty paragraph typed at the end
// of a note would otherwise carry the link and count as a change.
// What a run may hold and still show nothing: empty text, and comment marks mammoth does not write.
const isShownNothing = (node: unknown): boolean =>
  isNode(node) && ((node.type === "text" && node.value === "") || node.type === "commentReference");

const isEmptyRun = (node: unknown): boolean =>
  isNode(node) &&
  node.type === "run" &&
  Array.isArray(node.children) &&
  node.children.every(isShownNothing);

const isBlankParagraph = (node: unknown): boolean =>
  isNode(node) &&
  node.type === "paragraph" &&
  Array.isArray(node.children) &&
  node.children.every(isEmptyRun) &&
  (node.numbering === null || node.numbering === undefined);

const withoutTrailingBlanks = (children: unknown[]): unknown[] => {
  const shownEnd = children.reduce(
    (end: number, child, index) => (isBlankParagraph(child) ? end : index + 1),
    0,
  );
  return children.slice(0, shownEnd);
};

const preparedBody = (body: unknown[]): unknown[] => {
  const wrapped = prepare({ type: "body", children: body });
  return isNode(wrapped) && Array.isArray(wrapped.children)
    ? withoutTrailingBlanks(wrapped.children)
    : body;
};

const noteResolver = (document: Record<string, unknown>, order: Map<string, string>) => {
  const byKey = new Map(
    storedNotes(document).flatMap((note): [string, Note][] => {
      const noteId = order.get(noteKey(note));
      if (noteId === undefined) return [];
      const renumbered = { ...note, noteId, body: preparedBody(note.body) };
      return [[noteKey(renumbered), renumbered]];
    }),
  );
  return {
    resolve: (reference: unknown): Note | null =>
      isNoteReference(reference) ? (byKey.get(noteKey(reference)) ?? null) : null,
  };
};

// The note references in the order mammoth reads them, which sets the numbers notes are shown by.
export const noteReferenceKeys = (document: unknown): string[] =>
  isNode(document)
    ? [...referenceOrder(document, { numbers: new Map(), counts: new Map() }).keys()]
    : [];

export const wordLayoutDocument = (document: unknown): unknown => {
  if (!isNode(document)) return document;
  const order = referenceOrder(document, { numbers: new Map(), counts: new Map() });
  const prepared = renumber(prepare(document), order);
  return isNode(prepared) ? { ...prepared, notes: noteResolver(document, order) } : prepared;
};
