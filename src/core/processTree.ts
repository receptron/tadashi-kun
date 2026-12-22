export type ProcessRow = { pid: number; ppid: number };

const isProcessId = (value: number): boolean => Number.isSafeInteger(value) && value > 0;

// Reads the output of `ps -A -o pid=,ppid=`: two whole numbers per line, anything else skipped.
export const parseProcessTable = (text: string): ProcessRow[] =>
  text.split("\n").flatMap((line) => {
    const fields = line.trim().split(/\s+/).map(Number);
    const [pid, ppid] = fields;
    if (fields.length !== 2 || pid === undefined || ppid === undefined) return [];
    return isProcessId(pid) && Number.isSafeInteger(ppid) && ppid >= 0 ? [{ pid, ppid }] : [];
  });

const childrenByParent = (rows: ProcessRow[]): Map<number, number[]> =>
  rows.reduce((children, { pid, ppid }) => {
    children.set(ppid, [...(children.get(ppid) ?? []), pid]);
    return children;
  }, new Map<number, number[]>());

// Every process below the root, nearest first. The root itself is not included, and a loop in
// the table (a pid reused while it was read) cannot make it run forever.
export const descendantsOf = (root: number, rows: ProcessRow[]): number[] => {
  const children = childrenByParent(rows);
  const seen = new Set<number>([root]);
  const visit = (frontier: number[]): number[] => {
    const next = frontier.flatMap((pid) => children.get(pid) ?? []).filter((pid) => !seen.has(pid));
    next.forEach((pid) => seen.add(pid));
    return next.length === 0 ? [] : [...next, ...visit(next)];
  };
  return visit([root]);
};
