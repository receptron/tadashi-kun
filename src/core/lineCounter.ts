// Lines marked one at a time and never unmarked, asked whether any lies in a range.
export type LineCounter = {
  mark: (line: number) => void;
  anyIn: (from: number, to: number) => boolean;
};

// A Fenwick tree: marking and asking each walk only as many cells as the size has binary digits.
export const lineCounter = (size: number): LineCounter => {
  const cells = Array.from({ length: size + 1 }, () => 0);
  const before = (end: number): number => {
    let total = 0;
    let at = end;
    while (at > 0) {
      total += cells[at] ?? 0;
      at -= at & -at;
    }
    return total;
  };
  return {
    mark: (line) => {
      let at = line + 1;
      while (at > 0 && at <= size) {
        cells[at] = (cells[at] ?? 0) + 1;
        at += at & -at;
      }
    },
    anyIn: (from, to) => {
      const [low, high] = [Math.max(from, 0), Math.min(to, size - 1)];
      return low <= high && before(high + 1) - before(low) > 0;
    },
  };
};
