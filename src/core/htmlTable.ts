import { DocumentProblem } from "./documentProblem.js";
// Cells are kept apart, empty ones included, so a mark moved to the next column reads differently.
// A merged cell counts every column it covers, and a cell reaching down from the row above
// counts as a cell in each row it covers; otherwise a mark next to it would shift columns.
const CELL_SEPARATOR = " | ";
// The largest spans HTML allows; rowspan="0" covers the rest of its row group.
const MAX_COLSPAN = 1000;
const MAX_ROWSPAN = 65534;
const REST_OF_GROUP = Number.POSITIVE_INFINITY;
// Work spent on merged cells over the whole document: columns added, and spans carried into
// each row. A few spans must not cost more than a rule document could ever need.
const MAX_MERGED_WORK = 1_000_000;

export const TOO_MANY_MERGED_MESSAGE =
  "結合したマスが文書全体で多すぎて読めません。結合を外すか、表をいくつかのファイルに分けてから使ってください";

// Only columns a cell above still reaches into are kept, so a narrow row costs little.
type Grid = { rowsLeft: Map<number, number> };
type Row = { grid: Grid; column: number; slots: number; taken: Set<number>; pending: number };
export type TableState = { grids: Grid[]; rows: Row[]; mergedWork: number };

export const newTableState = (): TableState => ({ grids: [], rows: [], mergedWork: 0 });

const spend = (table: TableState, work: number): void => {
  table.mergedWork += work;
  if (table.mergedWork > MAX_MERGED_WORK) throw new DocumentProblem(TOO_MANY_MERGED_MESSAGE);
};

const nextSlot = (row: Row): string => {
  const separator = row.slots > 0 ? CELL_SEPARATOR : " ";
  row.slots += 1;
  return separator;
};

const addedSlots = (table: TableState, row: Row, count: number): string => {
  if (count <= 0) return "";
  spend(table, count);
  return Array.from({ length: count }, () => nextSlot(row)).join("");
};

// HTML reads an integer after ASCII spaces only; anything else is no number at all.
const HTML_INTEGER = /^[\t\n\f\r ]*([+-]?[0-9]+)/;

const integerOf = (value: string | undefined): number | null => {
  const digits = HTML_INTEGER.exec(value ?? "")?.[1];
  return digits === undefined ? null : Number.parseInt(digits, 10);
};

const spanOf = (value: string | undefined, max: number): number => {
  const span = integerOf(value);
  return span === null || span < 1 ? 1 : Math.min(span, max);
};

const rowSpanOf = (value: string | undefined): number =>
  integerOf(value) === 0 ? REST_OF_GROUP : spanOf(value, MAX_ROWSPAN);

// The columns and rows a cell covers, as the table counts them.
export const cellSpans = (attributes: Record<string, string>): string =>
  `${spanOf(attributes.colspan, MAX_COLSPAN)} ${rowSpanOf(attributes.rowspan)}`;

export const openTable = (table: TableState): void => {
  table.grids.push({ rowsLeft: new Map() });
};

export const closeTable = (table: TableState): void => {
  table.grids.pop();
};

// A cell reaches down only within its thead, tbody or tfoot.
export const endRowGroup = (table: TableState): void => {
  const grid = table.grids.at(-1);
  if (grid !== undefined) grid.rowsLeft = new Map();
};

// A hidden row is still a row the cell above covers, though its own cells are not counted.
// Returns the columns a cell above still covers in this row, for the layout.
export const openRow = (table: TableState, hidden: boolean): number[] => {
  const grid = table.grids.at(-1) ?? { rowsLeft: new Map() };
  spend(table, grid.rowsLeft.size);
  const taken = new Set<number>(hidden ? [] : grid.rowsLeft.keys());
  grid.rowsLeft = new Map(
    [...grid.rowsLeft].flatMap(([column, left]): [number, number][] =>
      left > 1 ? [[column, left - 1]] : [],
    ),
  );
  table.rows.push({ grid, column: 0, slots: 0, taken, pending: 0 });
  return [...taken].sort((a, b) => a - b);
};

// Columns still covered from above at the end of the row are cells of this row too.
export const closeRow = (table: TableState): string => {
  const row = table.rows.pop();
  if (row === undefined) return "";
  const lastCovered = [...row.taken].reduce((last, column) => Math.max(last, column), -1);
  const covered = lastCovered + 1 - row.column;
  return addedSlots(table, row, row.pending) + addedSlots(table, row, covered);
};

const claim = (row: Row, columns: number, rows: number): void => {
  if (rows > 1) {
    Array.from({ length: columns }, (_, offset) => row.column + offset).forEach((column) => {
      row.grid.rowsLeft.set(column, Math.max(row.grid.rowsLeft.get(column) ?? 0, rows - 1));
    });
  }
  row.column += columns;
  row.pending = columns - 1;
};

const skipCovered = (table: TableState, row: Row): string => {
  const start = row.column;
  while (row.taken.has(row.column)) row.column += 1;
  return addedSlots(table, row, row.column - start);
};

// The columns a cell spans are written when the next cell opens or the cell closes, whichever
// comes first, so a cell left open by an omitted end tag still counts them in place.
export const openCell = (
  table: TableState,
  hidden: boolean,
  attributes: Record<string, string>,
): string => {
  const row = table.rows.at(-1);
  if (row === undefined || hidden) return " ";
  const spanned = addedSlots(table, row, row.pending);
  row.pending = 0;
  const separator = skipCovered(table, row) + nextSlot(row);
  claim(row, spanOf(attributes.colspan, MAX_COLSPAN), rowSpanOf(attributes.rowspan));
  return spanned + separator;
};

// A cell's later lines start under the cell, after the separators of the columns before it.
export const cellIndent = (table: TableState, hidden: boolean): string => {
  const row = table.rows.at(-1);
  if (row === undefined || hidden) return "";
  return " " + CELL_SEPARATOR.repeat(Math.max(0, row.slots - 1));
};

export const closeCell = (table: TableState, hidden: boolean): string => {
  const row = table.rows.at(-1);
  if (row === undefined || hidden) return "";
  const spanned = addedSlots(table, row, row.pending);
  row.pending = 0;
  return spanned;
};
