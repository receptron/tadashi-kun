import type { RedoLines } from "./carrySpread.js";
import type { Span } from "./lineDependencies.js";
import { spanWaits, type SpanWaits } from "./spanSpread.js";

// What one check of a saved answer or rule read: old lines, and runs of old lines (an article's
// lines) it read as a whole.
export type Reads = { lines: number[]; spans: Span[] };

// How much work carrying over did, so tests can bound it without a clock.
export type CarryCounts = {
  // Answers and rules checked, the first full pass included.
  checks: number;
  // Readers handed back by lines read again.
  readerVisits: number;
  // Articles' fixed parts worked out (each run of lines once).
  spanScans: number;
  // Lines taken from the redo set to spread from.
  spreadTaken: number;
  // Lines of the redo set marked in the counter that answers range questions.
  counterMarks: number;
};

export const noCounts = (): CarryCounts => ({
  checks: 0,
  readerVisits: 0,
  spanScans: 0,
  spreadTaken: 0,
  counterMarks: 0,
});

// Checks one saved answer or rule against the lines read again so far: what it read if it stays,
// or null once it is dropped (having sent its own lines to be read again).
// Contract: it stays only if every line it read is still kept, so losing any one of them drops it
// for good; every read that depends on the redo set is in what it returns; and what a drop sends
// is fixed, whatever the redo set is.
export type Check = () => Reads | null;

export type Settling = {
  checks: readonly Check[];
  redo: RedoLines;
  newToOld: ReadonlyMap<number, number>;
  oldCount: number;
  spread: () => void;
  counts: CarryCounts;
};

// For each old line, the items that read it, alone or inside a run of lines.
type Watch = { byLine: Map<number, number[]>; spans: SpanWaits };

const watchReads = (watch: Watch, item: number, reads: Reads): void => {
  reads.lines.forEach((line) => {
    const readers = watch.byLine.get(line);
    if (readers === undefined) watch.byLine.set(line, [item]);
    else readers.push(item);
  });
  reads.spans.forEach((span) => watch.spans.wait(span, item));
};

// A line read again fails every reader of it, so its readers are handed back once and forgotten.
const readersOf = (watch: Watch, olds: readonly number[], counts: CarryCounts): number[] =>
  olds.flatMap((old) => {
    const readers = [...(watch.byLine.get(old) ?? []), ...watch.spans.take(old)];
    watch.byLine.delete(old);
    counts.readerVisits += readers.length;
    return readers;
  });

const freshRedo = (redo: RedoLines, cursor: { seen: number }): number[] => {
  const fresh = redo.since(cursor.seen);
  cursor.seen = redo.size;
  return fresh;
};

// Dropping one thing can make another line be read again, so this repeats until nothing more moves.
// By the contract at Check, after one full pass only the checks that read a line read again since
// need running, and they reach the same fixed point as checking everything on every pass.
export const settleChecks = (settling: Settling): boolean[] => {
  const { counts } = settling;
  const watch: Watch = { byLine: new Map(), spans: spanWaits(settling.oldCount) };
  const run = (check: Check | undefined): Reads | null => {
    counts.checks += 1;
    return check?.() ?? null;
  };
  settling.spread();
  const cursor = { seen: settling.redo.size };
  const stays = settling.checks.map((check, item) => {
    const reads = run(check);
    if (reads !== null) watchReads(watch, item, reads);
    return reads !== null;
  });
  let fresh = freshRedo(settling.redo, cursor);
  while (fresh.length > 0) {
    const olds = fresh.flatMap((line) => settling.newToOld.get(line) ?? []);
    readersOf(watch, olds, counts).forEach((item) => {
      if (stays[item] === true) stays[item] = run(settling.checks[item]) !== null;
    });
    settling.spread();
    fresh = freshRedo(settling.redo, cursor);
  }
  return stays;
};
