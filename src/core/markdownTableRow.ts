// Counted as markdown-it splits a table row: a pipe after a backslash is part of the cell,
// and an empty cell at either end is the row's border.
const CELL_BORDER = /(?<!\\)\|/;

export const cellsInTableRow = (line: string): number => {
  const cells = line.trim().split(CELL_BORDER);
  const leading = cells[0] === "" ? 1 : 0;
  const trailing = cells.length > leading && cells.at(-1) === "" ? 1 : 0;
  return cells.length - leading - trailing;
};
