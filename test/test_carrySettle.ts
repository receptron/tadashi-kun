import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  noCounts,
  settleChecks,
  type CarryCounts,
  type Check,
  type Reads,
} from "../src/core/carrySettle.js";
import { RedoLines } from "../src/core/carrySpread.js";
import type { Span } from "../src/core/lineDependencies.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const RUNS = 3000;
const MAX_LINES = 30;
const MAX_ITEMS = 12;
const PAIRED_ODDS = 0.85;
const SPREAD_ODDS = 0.3;
const SPAN_ODDS = 0.3;
const START_ODDS = 0.1;

// A saved item reads some old lines and runs of old lines; it drops once any of them is read
// again, and then sends its own lines to be read again, as answers and rules do.
type Item = { lines: number[]; spans: Span[]; sends: number[] };

type World = {
  oldCount: number;
  newToOld: Map<number, number>;
  oldToNew: Map<number, number>;
  // A line read again makes these lines be read again too.
  spreadsTo: number[][];
  items: Item[];
  start: number[];
};

const draw = (random: () => number, count: number, below: number): number[] =>
  Array.from({ length: count }, () => Math.floor(random() * below));

const randomPairs = (random: () => number, oldCount: number, newCount: number) => {
  const olds = Array.from({ length: oldCount }, (_, old) => old).filter(
    () => random() < PAIRED_ODDS,
  );
  return olds.map((old) => [Math.floor(random() * newCount), old] as const);
};

const randomSpan = (random: () => number, oldCount: number): Span => {
  const [from, to] = draw(random, 2, oldCount).sort((a, b) => a - b);
  return { from: from ?? 0, to: to ?? 0 };
};

const randomWorld = (random: () => number): World => {
  const oldCount = 1 + Math.floor(random() * MAX_LINES);
  const newCount = 1 + Math.floor(random() * MAX_LINES);
  const newToOld = new Map(randomPairs(random, oldCount, newCount));
  const oldToNew = new Map([...newToOld].map(([next, old]) => [old, next]));
  const shared = randomSpan(random, oldCount);
  const items = Array.from({ length: Math.floor(random() * MAX_ITEMS) }, () => ({
    lines: draw(random, Math.floor(random() * 4), oldCount),
    spans: random() < SPAN_ODDS ? [random() < 0.5 ? shared : randomSpan(random, oldCount)] : [],
    sends: draw(random, Math.floor(random() * 3), oldCount),
  }));
  return {
    oldCount,
    newToOld,
    oldToNew,
    spreadsTo: Array.from({ length: newCount }, () =>
      draw(random, random() < SPREAD_ODDS ? 1 : 0, newCount),
    ),
    items,
    start: [...newToOld.keys()].filter(() => random() < START_ODDS),
  };
};

const spreadAll = (world: World, redo: RedoLines): void => {
  const queue = [...redo];
  let line = queue.pop();
  while (line !== undefined) {
    (world.spreadsTo[line] ?? []).forEach((next) => {
      if (redo.has(next)) return;
      redo.add(next);
      queue.push(next);
    });
    line = queue.pop();
  }
};

const isKept = (world: World, redo: RedoLines, old: number): boolean => {
  const next = world.oldToNew.get(old);
  return next !== undefined && !redo.has(next);
};

const spanLines = (span: Span): number[] =>
  Array.from({ length: span.to - span.from + 1 }, (_, offset) => span.from + offset);

const checksFor = (world: World, redo: RedoLines): Check[] =>
  world.items.map((item) => (): Reads | null => {
    const read = [...item.lines, ...item.spans.flatMap(spanLines)];
    if (read.every((old) => isKept(world, redo, old)))
      return { lines: item.lines, spans: item.spans };
    item.sends.forEach((old) => {
      const next = world.oldToNew.get(old);
      if (next !== undefined) redo.add(next);
    });
    return null;
  });

type Settled = { stays: boolean[]; redo: number[] };

// Every item checked again on every pass until a pass adds nothing: slow, but plainly a fixed point.
const settledByPasses = (world: World): Settled => {
  const redo = new RedoLines(world.start);
  const checks = checksFor(world, redo);
  const passes = { stays: checks.map(() => true), before: -1 };
  while (passes.before !== redo.size) {
    spreadAll(world, redo);
    passes.before = redo.size;
    passes.stays = checks.map((check) => check() !== null);
  }
  return { stays: passes.stays, redo: [...redo].sort((a, b) => a - b) };
};

const settledByWatching = (world: World, counts: CarryCounts = noCounts()): Settled => {
  const redo = new RedoLines(world.start);
  const stays = settleChecks({
    checks: checksFor(world, redo),
    redo,
    newToOld: world.newToOld,
    oldCount: world.oldCount,
    spread: () => spreadAll(world, redo),
    counts,
  });
  return { stays, redo: [...redo].sort((a, b) => a - b) };
};

const identity = (count: number): Map<number, number> =>
  new Map(Array.from({ length: count }, (_, line) => [line, line]));

const LINKS = 200;

// Item k reads lines k and k+1; the last line is read again, so one item falls after another.
const chainWorld = (): World => ({
  oldCount: LINKS + 1,
  newToOld: identity(LINKS + 1),
  oldToNew: identity(LINKS + 1),
  spreadsTo: Array.from({ length: LINKS + 1 }, () => []),
  items: Array.from({ length: LINKS }, (_, index) => ({
    lines: [index, index + 1],
    spans: [],
    sends: [index, index + 1],
  })),
  start: [LINKS],
});

// Many items read one long run; a last item reads a line read again and sends back the run's last
// line, and each line of the run then brings back the one before it in its own batch.
const sharedRunWorld = (): World => {
  const run = { from: 0, to: LINKS - 1 };
  const links = Array.from({ length: LINKS }, (_, line) => ({
    lines: [line],
    spans: [],
    sends: line > 0 ? [line - 1] : [],
  }));
  return {
    oldCount: LINKS + 1,
    newToOld: identity(LINKS + 1),
    oldToNew: identity(LINKS + 1),
    spreadsTo: Array.from({ length: LINKS + 1 }, () => []),
    items: [
      ...Array.from({ length: LINKS }, () => ({ lines: [], spans: [run], sends: [] })),
      ...links,
      { lines: [LINKS], spans: [], sends: [LINKS - 1] },
    ],
    start: [LINKS],
  };
};

describe("settleChecks", () => {
  const seed = seedFromEnv();
  it(`reaches the same fixed point as checking everything on every pass (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach((_, run) => {
      const world = randomWorld(random);
      assert.deepEqual(
        settledByWatching(world),
        settledByPasses(world),
        `seed ${seed} run ${run}: ${JSON.stringify(world)}`,
      );
    });
  });

  it("checks each link of a chain a bounded number of times", () => {
    const counts = noCounts();
    const settled = settledByWatching(chainWorld(), counts);
    assert.deepEqual(settled, settledByPasses(chainWorld()));
    assert.equal(settled.redo.length, LINKS + 1);
    assert.ok(counts.checks <= 2 * LINKS, `${counts.checks} checks`);
  });

  it("hands each reader of a run back once, however many batches its lines arrive in", () => {
    const counts = noCounts();
    const settled = settledByWatching(sharedRunWorld(), counts);
    assert.deepEqual(settled, settledByPasses(sharedRunWorld()));
    assert.equal(
      settled.stays.some((stays) => stays),
      false,
    );
    // A run sits at a few nodes of a tree over the lines, so a reader can come back from each.
    const nodes = 2 * Math.ceil(Math.log2(LINKS + 1));
    const readers = LINKS * nodes + 2 * LINKS + 1;
    assert.ok(counts.readerVisits <= readers, `${counts.readerVisits} visits`);
  });

  it("drops an item reading a run once a line of the run is read again", () => {
    const world: World = {
      oldCount: 3,
      newToOld: identity(3),
      oldToNew: identity(3),
      spreadsTo: [[], [], []],
      items: [
        { lines: [], spans: [{ from: 0, to: 1 }], sends: [] },
        { lines: [2], spans: [], sends: [1] },
      ],
      start: [2],
    };
    assert.deepEqual(settledByWatching(world), { stays: [false, false], redo: [1, 2] });
  });
});
