// Word draws two tables with nothing between them as one table when they share a style, and
// as two otherwise. Every such boundary is marked with what Word does there, so a move across it
// counts whichever way it goes; the layout turns the joined mark into an entry of Word's own.
export const APART_STYLE_NAME = "tadashi-kun table apart";
export const JOINED_STYLE_NAME = "tadashi-kun table joined";
export const APART_CLASS = "apart";
export const JOINED_CLASS = "joined";

type WordElement = { type: string; children?: unknown[]; styleId?: unknown; styleName?: unknown };

const isWordElement = (value: unknown): value is WordElement =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

const isTable = (value: unknown): value is WordElement =>
  isWordElement(value) && value.type === "table";

// mammoth keeps the ID of a style the file does not define, which Word treats as no style, and
// gives no name to a defined style without one, which Word still joins by.
const effectiveStyle = (table: WordElement, defined: ReadonlySet<string>): unknown =>
  typeof table.styleName === "string" ||
  (typeof table.styleId === "string" && defined.has(table.styleId))
    ? table.styleId
    : null;

const boundaryName = (
  previous: unknown,
  table: WordElement,
  defined: ReadonlySet<string>,
): string | null => {
  if (!isTable(previous)) return null;
  const same = effectiveStyle(previous, defined) === effectiveStyle(table, defined);
  return same ? JOINED_STYLE_NAME : APART_STYLE_NAME;
};

// Every table's own style name is replaced, so a style that happens to share a mark's name
// cannot pass for it.
const markChildren = (children: unknown[], defined: ReadonlySet<string>): unknown[] =>
  children.map((child, index) => {
    const marked = markApartTables(child, defined);
    if (!isTable(marked) || !isTable(child)) return marked;
    return { ...marked, styleName: boundaryName(children[index - 1], child, defined) };
  });

export const markApartTables = (
  element: unknown,
  defined: ReadonlySet<string> = new Set(),
): unknown => {
  if (!isWordElement(element) || !Array.isArray(element.children)) return element;
  return { ...element, children: markChildren(element.children, defined) };
};
