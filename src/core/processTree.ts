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

const childrenByParent = (rows: ProcessRow[]): Map<number, number[]> => {
  const children = new Map<number, number[]>();
  rows.forEach(({ pid, ppid }) => {
    const siblings = children.get(ppid);
    if (siblings === undefined) children.set(ppid, [pid]);
    else siblings.push(pid);
  });
  return children;
};

// Every process below the root, nearest first, without the root. A queue rather than recursion,
// so a deep table cannot overflow the stack; a loop in the table (a pid reused while it was read)
// cannot make it run forever.
export const descendantsOf = (root: number, rows: ProcessRow[]): number[] => {
  const children = childrenByParent(rows);
  const seen = new Set<number>([root]);
  const found: number[] = [];
  const queue = [root];
  let next = 0;
  while (next < queue.length) {
    const parent = queue[next];
    next += 1;
    (children.get(parent) ?? []).forEach((pid) => {
      if (seen.has(pid)) return;
      seen.add(pid);
      found.push(pid);
      queue.push(pid);
    });
  }
  return found;
};
