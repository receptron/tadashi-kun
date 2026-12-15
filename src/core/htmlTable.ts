// Cells are kept apart, empty ones included, so a mark moved to the next column reads differently.
// A merged cell counts every column it covers, and a cell reaching down from the row above
// counts as a cell in each row it covers; otherwise a mark next to it would shift columns.
const CELL_SEPARATOR = " | ";
// The largest spans HTML allows; rowspan="0" covers the rest of the table.
const MAX_COLSPAN = 1000;
const MAX_ROWSPAN = 65534;

type Grid = { rowsLeft: number[] };
type Row = { grid: Grid; column: number; slots: number; taken: boolean[] };
export type TableState = { grids: Grid[]; rows: Row[]; extraSlots: number[] };

export const newTableState = (): TableState => ({ grids: [], rows: [], extraSlots: [] });

const nextSlot = (row: Row): string => {
  const separator = row.slots > 0 ? CELL_SEPARATOR : " ";
  row.slots += 1;
  return separator;
};

const slots = (row: Row, count: number): string =>
  Array.from({ length: Math.max(0, count) }, () => nextSlot(row)).join("");

const spanOf = (value: string | undefined, max: number): number => {
  const span = Number.parseInt(value ?? "", 10);
  return Number.isNaN(span) || span < 1 ? 1 : Math.min(span, max);
};

const rowSpanOf = (value: string | undefined): number =>
  Number.parseInt(value ?? "", 10) === 0 ? MAX_ROWSPAN : spanOf(value, MAX_ROWSPAN);

export const openTable = (table: TableState): void => {
  table.grids.push({ rowsLeft: [] });
};

export const closeTable = (table: TableState): void => {
  table.grids.pop();
};

export const openRow = (table: TableState, hidden: boolean): void => {
  const grid = table.grids.at(-1) ?? { rowsLeft: [] };
  const taken = hidden ? [] : grid.rowsLeft.map((left) => left > 0);
  if (!hidden) grid.rowsLeft = grid.rowsLeft.map((left) => Math.max(0, left - 1));
  table.rows.push({ grid, column: 0, slots: 0, taken });
};

// Columns still covered from above at the end of the row are cells of this row too.
export const closeRow = (table: TableState): string => {
  const row = table.rows.pop();
  if (row === undefined) return "";
  return slots(row, row.taken.lastIndexOf(true) + 1 - row.column);
};

const claim = (row: Row, columns: number, rows: number): void => {
  Array.from({ length: columns }, (_, offset) => row.column + offset).forEach((column) => {
    while (row.grid.rowsLeft.length <= column) row.grid.rowsLeft.push(0);
    row.grid.rowsLeft[column] = Math.max(row.grid.rowsLeft[column] ?? 0, rows - 1);
  });
  row.column += columns;
};

export const openCell = (
  table: TableState,
  hidden: boolean,
  attributes: Record<string, string>,
): string => {
  const row = table.rows.at(-1);
  if (row === undefined || hidden) {
    table.extraSlots.push(0);
    return " ";
  }
  const before: string[] = [];
  while (row.taken[row.column] === true) {
    before.push(nextSlot(row));
    row.column += 1;
  }
  before.push(nextSlot(row));
  const columns = spanOf(attributes.colspan, MAX_COLSPAN);
  claim(row, columns, rowSpanOf(attributes.rowspan));
  table.extraSlots.push(columns - 1);
  return before.join("");
};

export const closeCell = (table: TableState): string => {
  const extra = table.extraSlots.pop() ?? 0;
  const row = table.rows.at(-1);
  return row === undefined ? "" : slots(row, extra);
};
