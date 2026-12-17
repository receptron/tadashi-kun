import { storedNotes } from "./wordLayoutTree.js";

// Word may draw two tables with nothing between them as one, by rules that depend on their
// styles, their position on the page and more; the reader does not imitate them and asks for a
// paragraph between the tables instead. Read in mammoth's own tree, so what mammoth leaves out
// (deleted rows, comment marks, content-control wrappers) counts as nothing, as it does in Word.
type WordElement = { type: string; children?: unknown[] };

const isWordElement = (value: unknown): value is WordElement =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

const isTable = (value: unknown): boolean => isWordElement(value) && value.type === "table";

// A bookmark shows nothing, so tables either side of one still touch.
const isBookmark = (value: unknown): boolean =>
  isWordElement(value) && value.type === "bookmarkStart";

const touchesAmong = (children: unknown[]): boolean => {
  const shown = children.filter((child) => !isBookmark(child));
  return shown.some((child, index) => index > 0 && isTable(child) && isTable(shown[index - 1]));
};

const touchesIn = (element: unknown): boolean => {
  if (!isWordElement(element) || !Array.isArray(element.children)) return false;
  return touchesAmong(element.children) || element.children.some(touchesIn);
};

// Whether the document, or any footnote or endnote in it, has two tables with nothing between.
export const hasTouchingTables = (document: unknown): boolean =>
  touchesIn(document) ||
  storedNotes(document).some((note) => touchesAmong(note.body) || note.body.some(touchesIn));
