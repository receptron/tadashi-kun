// Word draws two tables with nothing between them as one table only when they share a style, so
// a table that starts a new one is marked for the layout.
export const APART_STYLE_NAME = "tadashi-kun table apart";

type WordElement = { type: string; children?: unknown[]; styleId?: unknown; styleName?: unknown };

const isWordElement = (value: unknown): value is WordElement =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

const isTable = (value: unknown): value is WordElement =>
  isWordElement(value) && value.type === "table";

// A bookmark shows nothing, so it neither joins nor parts the tables either side of it.
const isBookmark = (value: unknown): boolean =>
  isWordElement(value) && value.type === "bookmarkStart";

const startsApart = (previous: unknown, element: unknown): boolean =>
  isTable(previous) && isTable(element) && previous.styleId !== element.styleId;

// Every table's own style name is replaced, so a style that happens to share the mark's name
// cannot pass for it.
const markTable = (table: WordElement, apart: boolean): WordElement => ({
  ...table,
  styleName: apart ? APART_STYLE_NAME : null,
});

const markChildren = (children: unknown[]): unknown[] =>
  children.map((child, index) => {
    const marked = markApartTables(child);
    if (!isTable(marked)) return marked;
    const previous = children
      .slice(0, index)
      .filter((sibling) => !isBookmark(sibling))
      .at(-1);
    return markTable(marked, startsApart(previous, child));
  });

export const markApartTables = (element: unknown): unknown => {
  if (!isWordElement(element) || !Array.isArray(element.children)) return element;
  return { ...element, children: markChildren(element.children) };
};
