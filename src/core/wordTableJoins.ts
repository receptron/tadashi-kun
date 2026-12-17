// Word draws two tables with nothing between them as one table only when they share a style, so
// a table that starts a new one is marked for the layout.
export const APART_STYLE_NAME = "tadashi-kun table apart";

type WordElement = { type: string; children?: unknown[]; styleId?: unknown };

const isWordElement = (value: unknown): value is WordElement =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

const isTable = (value: unknown): value is WordElement =>
  isWordElement(value) && value.type === "table";

const startsApart = (previous: unknown, element: unknown): boolean =>
  isTable(previous) && isTable(element) && previous.styleId !== element.styleId;

const markChildren = (children: unknown[]): unknown[] =>
  children.map((child, index) => {
    const marked = markApartTables(child);
    if (!isWordElement(marked) || !startsApart(children[index - 1], child)) return marked;
    return { ...marked, styleName: APART_STYLE_NAME };
  });

export const markApartTables = (element: unknown): unknown => {
  if (!isWordElement(element) || !Array.isArray(element.children)) return element;
  return { ...element, children: markChildren(element.children) };
};
