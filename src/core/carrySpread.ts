import type { Span } from "./lineDependencies.js";
import {
  closeOpen,
  movedTogether,
  openFinder,
  shiftsOf,
  spanWaits,
  type Shifts,
  type SpanWaits,
} from "./spanSpread.js";
import type { LineMark } from "./state.js";

// Lines to read again; it only grows. It keeps the order lines joined so the newest are found
// without copying the whole set each time.
export class RedoLines {
  private readonly members = new Set<number>();
  private readonly order: number[] = [];

  constructor(lines: Iterable<number> = []) {
    [...lines].forEach((line) => this.add(line));
  }

  get size(): number {
    return this.order.length;
  }

  has(line: number): boolean {
    return this.members.has(line);
  }

  add(line: number): void {
    if (this.members.has(line)) return;
    this.members.add(line);
    this.order.push(line);
  }

  // The lines that joined after the first `count`, in the order they joined.
  since(count: number): number[] {
    return this.order.slice(count);
  }

  [Symbol.iterator](): Iterator<number> {
    return this.order[Symbol.iterator]();
  }
}

// What spreading needs of the lines paired between the saved version and this one.
export type Spreadable = {
  lines: { old: readonly LineMark[]; current: readonly LineMark[] };
  oldToNew: ReadonlyMap<number, number>;
  newToOld: ReadonlyMap<number, number>;
  redo: RedoLines;
  dependencies: readonly (readonly Span[])[];
  sentences: { old: readonly number[][]; current: readonly number[][] };
};

type Add = (line: number) => void;

type Spreading = {
  seeded: boolean;
  // How many redo lines earlier calls took; each was spread before that call returned.
  taken: number;
  spread: Set<number>;
  sentOnce: Set<string>;
  byLabel: Map<string, number[]>;
  sentenceOf: Map<number, number>;
  oldSentenceOf: Map<number, number>;
  waits: SpanWaits;
  openCurrent: (from: number) => number;
  openOld: (from: number) => number;
};

const sentenceIndex = (sentences: readonly number[][]): Map<number, number> =>
  new Map(sentences.flatMap((lines, sentence) => lines.map((line) => [line, sentence] as const)));

const groupByLabel = (marks: readonly LineMark[]): Map<string, number[]> =>
  marks.reduce((byLabel, mark, line) => {
    const group = byLabel.get(mark.label) ?? [];
    group.push(line);
    return byLabel.set(mark.label, group);
  }, new Map<string, number[]>());

const spreadings = new WeakMap<Spreadable, Spreading>();
const spreadingOf = (lines: Spreadable): Spreading => {
  const known = spreadings.get(lines);
  if (known !== undefined) return known;
  const built: Spreading = {
    seeded: false,
    taken: 0,
    spread: new Set(),
    sentOnce: new Set(),
    byLabel: groupByLabel(lines.lines.current),
    sentenceOf: sentenceIndex(lines.sentences.current),
    oldSentenceOf: sentenceIndex(lines.sentences.old),
    waits: spanWaits(lines.lines.current.length),
    openCurrent: openFinder((line) => lines.redo.has(line), lines.lines.current.length),
    openOld: openFinder((old) => {
      const next = lines.oldToNew.get(old);
      return next === undefined || lines.redo.has(next);
    }, lines.lines.old.length),
  };
  spreadings.set(lines, built);
  return built;
};

const sendOnce = (spreading: Spreading, key: string, send: () => void): void => {
  if (spreading.sentOnce.has(key)) return;
  spreading.sentOnce.add(key);
  send();
};

const addOld = (lines: Spreadable, olds: readonly number[], add: Add): void =>
  olds.forEach((old) => {
    const next = lines.oldToNew.get(old);
    if (next !== undefined) add(next);
  });

const oldSentence = (lines: Spreadable, spreading: Spreading, sentence: number, add: Add) =>
  sendOnce(spreading, `old:${sentence}`, () =>
    addOld(lines, lines.sentences.old[sentence] ?? [], add),
  );

// A line read again or gone may no longer point where it did, so what it pointed at is read again.
const oldTargets = (lines: Spreadable, spreading: Spreading, old: number, add: Add): void => {
  const last = lines.lines.old.length - 1;
  (lines.lines.old[old]?.leansOn ?? [])
    .flat()
    .forEach((span) =>
      closeOpen(spreading.openOld, { from: span.from, to: Math.min(span.to, last) }, (open) =>
        addOld(lines, [open], add),
      ),
    );
};

const shiftsByLines = new WeakMap<Spreadable, { current: Shifts; old: Shifts }>();
const shiftsFor = (lines: Spreadable): { current: Shifts; old: Shifts } => {
  const known = shiftsByLines.get(lines);
  if (known !== undefined) return known;
  const moved = (count: number, partner: ReadonlyMap<number, number>) =>
    Array.from({ length: count }, (_, line) => {
      const other = partner.get(line);
      return other === undefined ? undefined : other - line;
    });
  const built = {
    current: shiftsOf(moved(lines.lines.current.length, lines.newToOld)),
    old: shiftsOf(moved(lines.lines.old.length, lines.oldToNew)),
  };
  shiftsByLines.set(lines, built);
  return built;
};

// A span still says the same thing when its lines sit at the same distance as before, with nothing
// added or removed inside it or right after it, and none of its lines is read again.
const staysPut = (lines: Spreadable, line: number, span: Span): boolean => {
  const at = lines.newToOld.get(line);
  if (at === undefined) return false;
  const after = span.to + 1;
  const endHolds =
    after < lines.lines.current.length
      ? !lines.newToOld.has(after) || lines.newToOld.get(after) === at + (after - line)
      : at + (span.to - line) === lines.lines.old.length - 1;
  return movedTogether(shiftsFor(lines).current, span.from, span.to, at - line) && endHolds;
};

// The saved span and the current one are the same lines, one for one, "none" included.
export const sameLines = (lines: Spreadable, before: Span, now: Span): boolean => {
  const last = lines.lines.old.length - 1;
  const length = Math.max(0, Math.min(before.to, last) - before.from + 1);
  if (length !== Math.max(0, now.to - now.from + 1)) return false;
  const shift = now.from - before.from;
  return movedTogether(shiftsFor(lines).old, before.from, before.from + length - 1, shift);
};

// Old lines from..to sit, one for one, `shift` lines further on now (an empty run always does).
export const oldMovedTogether = (lines: Spreadable, from: number, to: number, shift: number) =>
  movedTogether(shiftsFor(lines).old, from, to, shift);

// What holds before anything is read again: labels that now gather lines of different labels, old
// sentences that lost a line, spans whose lines moved, and what lines gone from the text pointed at.
const seed = (lines: Spreadable, spreading: Spreading, add: Add): void => {
  spreading.byLabel.forEach((group, label) => {
    const oldLabels = new Set(
      group.map((line) => lines.lines.old[lines.newToOld.get(line) ?? -1]?.label),
    );
    if (oldLabels.size > 1) sendOnce(spreading, `label:${label}`, () => group.forEach(add));
  });
  lines.sentences.old.forEach((sentence, index) => {
    if (sentence.some((old) => !lines.oldToNew.has(old))) oldSentence(lines, spreading, index, add);
  });
  lines.dependencies.forEach((spans, line) =>
    spans.forEach((span) => {
      if (lines.redo.has(line)) return;
      if (staysPut(lines, line, span)) spreading.waits.wait(span, line);
      else add(line);
    }),
  );
  lines.lines.old.forEach((_, old) => {
    if (!lines.oldToNew.has(old)) oldTargets(lines, spreading, old, add);
  });
};

// One line read again sends back its label, its sentence (before and now), what it pointed at
// (before and now), and every line whose span holds it.
const spreadFrom = (lines: Spreadable, spreading: Spreading, line: number, add: Add): void => {
  const label = lines.lines.current[line]?.label;
  if (label !== undefined)
    sendOnce(spreading, `label:${label}`, () => (spreading.byLabel.get(label) ?? []).forEach(add));
  const sentence = spreading.sentenceOf.get(line);
  if (sentence !== undefined)
    sendOnce(spreading, `sentence:${sentence}`, () =>
      (lines.sentences.current[sentence] ?? []).forEach(add),
    );
  const old = lines.newToOld.get(line);
  if (old !== undefined) {
    const before = spreading.oldSentenceOf.get(old);
    if (before !== undefined) oldSentence(lines, spreading, before, add);
    oldTargets(lines, spreading, old, add);
  }
  spreading.waits.take(line).forEach(add);
  const last = lines.lines.current.length - 1;
  (lines.dependencies[line] ?? []).forEach((span) =>
    closeOpen(spreading.openCurrent, { from: span.from, to: Math.min(span.to, last) }, add),
  );
};

// Every line that must be read again once these are: the smallest set closed under the rules
// above, which does not depend on the order lines are taken in, so each line is taken once.
export const spreadOverLines = (lines: Spreadable, counts?: { spreadTaken: number }): void => {
  const spreading = spreadingOf(lines);
  const queue = lines.redo.since(spreading.taken);
  if (counts !== undefined) counts.spreadTaken += queue.length;
  const add: Add = (line) => {
    if (lines.redo.has(line)) return;
    lines.redo.add(line);
    queue.push(line);
  };
  if (!spreading.seeded) {
    spreading.seeded = true;
    seed(lines, spreading, add);
  }
  let line = queue.pop();
  while (line !== undefined) {
    if (!spreading.spread.has(line)) {
      spreading.spread.add(line);
      spreadFrom(lines, spreading, line, add);
    }
    line = queue.pop();
  }
  spreading.taken = lines.redo.size;
};
