import type { Span } from "./lineDependencies.js";

// How far each line moved between two versions (undefined when it has no partner), and for each
// line the last line of the run that moved by the same amount, so a span is checked by its ends.
export type Shifts = { moved: readonly (number | undefined)[]; runEnd: readonly number[] };

export const shiftsOf = (moved: readonly (number | undefined)[]): Shifts => {
  const runEnd = moved.reduceRight<number[]>((ends, shift, line) => {
    const continues = shift !== undefined && moved[line + 1] === shift;
    ends[line] = continues ? (ends[line + 1] ?? line) : line;
    return ends;
  }, []);
  return { moved, runEnd };
};

// Every line from..to moved by `shift`; an empty span always did.
export const movedTogether = (shifts: Shifts, from: number, to: number, shift: number): boolean =>
  from > to || (shifts.moved[from] === shift && (shifts.runEnd[from] ?? -1) >= to);

// The first open line at or after `from`: `size` when none below it is open, and `from` itself when
// it is past `size`, so callers keep their spans below `size`. A closed line stays closed, so a run
// of closed lines is jumped over once and remembered.
export const openFinder = (
  isClosed: (line: number) => boolean,
  size: number,
): ((from: number) => number) => {
  const jumps = new Map<number, number>();
  return (from) => {
    const passed: number[] = [];
    let at = Math.max(from, 0);
    while (at < size && isClosed(at)) {
      passed.push(at);
      at = jumps.get(at) ?? at + 1;
    }
    passed.forEach((line) => jumps.set(line, at));
    return at;
  };
};

// Every open line from..to, each closed by `close` before the next is looked for.
export const closeOpen = (
  findOpen: (from: number) => number,
  span: Span,
  close: (line: number) => void,
): void => {
  let at = findOpen(span.from);
  while (at <= span.to) {
    close(at);
    at = findOpen(at + 1);
  }
};

// Spans waiting for any of their lines. Taking a line hands back the owner of every span that holds
// it. A span is kept at a few nodes of a tree over the lines and a node is emptied when taken, so an
// owner can come back once from each of its span's nodes; callers ignore owners already added.
export type SpanWaits = {
  wait: (span: Span, owner: number) => void;
  take: (line: number) => number[];
};

export const spanWaits = (size: number): SpanWaits => {
  const nodes = new Map<number, number[]>();
  const place = (node: number, low: number, high: number, span: Span, owner: number): void => {
    if (span.to < low || span.from > high) return;
    if (span.from <= low && high <= span.to) {
      const owners = nodes.get(node) ?? [];
      owners.push(owner);
      nodes.set(node, owners);
      return;
    }
    const middle = Math.floor((low + high) / 2);
    place(node * 2, low, middle, span, owner);
    place(node * 2 + 1, middle + 1, high, span, owner);
  };
  const take = (line: number): number[] => {
    const taken: number[] = [];
    let [node, low, high] = [1, 0, size - 1];
    while (line >= low && line <= high) {
      (nodes.get(node) ?? []).forEach((owner) => taken.push(owner));
      nodes.delete(node);
      if (low === high) break;
      const middle = Math.floor((low + high) / 2);
      [node, low, high] =
        line <= middle ? [node * 2, low, middle] : [node * 2 + 1, middle + 1, high];
    }
    return taken;
  };
  return {
    wait: (span, owner) => {
      if (size > 0 && span.from <= span.to) place(1, 0, size - 1, span, owner);
    },
    take,
  };
};
