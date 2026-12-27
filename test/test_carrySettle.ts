import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { settleChecks, type Check, type Reads } from "../src/core/carrySettle.js";
import { RedoLines } from "../src/core/carrySpread.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const RUNS = 3000;
const MAX_LINES = 30;
const MAX_ITEMS = 12;

// A saved item reads some old lines and whole articles; it drops once any of them is read again,
// and then sends its own lines to be read again, as answers and rules do.
type Item = { lines: number[]; articles: string[]; sends: number[] };

type World = {
  oldCount: number;
  newToOld: Map<number, number>;
  oldToNew: Map<number, number>;
  // A line read again makes these lines be read again too.
  spreadsTo: number[][];
  articles: Map<string, number[]>;
  items: Item[];
  start: number[];
};

const draw = (random: () => number, count: number, below: number): number[] =>
  Array.from({ length: count }, () => Math.floor(random() * below));

const randomPairs = (random: () => number, oldCount: number, newCount: number) => {
  const olds = Array.from({ length: oldCount }, (_, old) => old).filter(() => random() < 0.85);
  return olds.map((old) => [Math.floor(random() * newCount), old] as const);
};

const randomWorld = (random: () => number): World => {
  const oldCount = 1 + Math.floor(random() * MAX_LINES);
  const newCount = 1 + Math.floor(random() * MAX_LINES);
  const newToOld = new Map(randomPairs(random, oldCount, newCount));
  const oldToNew = new Map([...newToOld].map(([next, old]) => [old, next]));
  const pairedNew = [...newToOld.keys()];
  const articles = new Map(
    Array.from({ length: Math.floor(random() * 4) }, (_, index) => [
      `第${index + 1}条`,
      draw(random, 1 + Math.floor(random() * 5), oldCount),
    ]),
  );
  const names = [...articles.keys(), "第9条"];
  const items = Array.from({ length: Math.floor(random() * MAX_ITEMS) }, () => ({
    lines: draw(random, Math.floor(random() * 4), oldCount),
    articles: draw(random, random() < 0.3 ? 1 : 0, names.length).flatMap((at) => names[at] ?? []),
    sends: draw(random, Math.floor(random() * 3), oldCount),
  }));
  return {
    oldCount,
    newToOld,
    oldToNew,
    spreadsTo: Array.from({ length: newCount }, () =>
      draw(random, random() < 0.3 ? 1 : 0, newCount),
    ),
    articles,
    items,
    start: pairedNew.filter(() => random() < 0.1),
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

const checksFor = (world: World, redo: RedoLines): Check[] =>
  world.items.map((item) => (): Reads | null => {
    const read = [
      ...item.lines,
      ...item.articles.flatMap((name) => world.articles.get(name) ?? []),
    ];
    if (read.every((old) => isKept(world, redo, old)))
      return { lines: item.lines, articles: item.articles };
    item.sends.forEach((old) => {
      const next = world.oldToNew.get(old);
      if (next !== undefined) redo.add(next);
    });
    return null;
  });

// Every item checked again on every pass until a pass adds nothing: slow, but plainly a fixed point.
const settledByPasses = (world: World): { stays: boolean[]; redo: number[] } => {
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

const settledByWatching = (world: World): { stays: boolean[]; redo: number[] } => {
  const redo = new RedoLines(world.start);
  const stays = settleChecks({
    checks: checksFor(world, redo),
    redo,
    newToOld: world.newToOld,
    spread: () => spreadAll(world, redo),
    articleLines: (article) => world.articles.get(article) ?? [],
  });
  return { stays, redo: [...redo].sort((a, b) => a - b) };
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
        `seed ${seed} run ${run}: ${JSON.stringify({ ...world, articles: [...world.articles] })}`,
      );
    });
  });

  it("drops a chain of items one link at a time", () => {
    const links = 50;
    const world: World = {
      oldCount: links + 1,
      newToOld: new Map(Array.from({ length: links + 1 }, (_, line) => [line, line])),
      oldToNew: new Map(Array.from({ length: links + 1 }, (_, line) => [line, line])),
      spreadsTo: Array.from({ length: links + 1 }, () => []),
      articles: new Map(),
      items: Array.from({ length: links }, (_, index) => ({
        lines: [index, index + 1],
        articles: [],
        sends: [index, index + 1],
      })),
      start: [links],
    };
    const settled = settledByWatching(world);
    assert.deepEqual(settled, settledByPasses(world));
    assert.equal(settled.redo.length, links + 1);
  });

  it("drops an item reading a whole article once a line of the article is read again", () => {
    const world: World = {
      oldCount: 3,
      newToOld: new Map([
        [0, 0],
        [1, 1],
        [2, 2],
      ]),
      oldToNew: new Map([
        [0, 0],
        [1, 1],
        [2, 2],
      ]),
      spreadsTo: [[], [], []],
      articles: new Map([["第1条", [0, 1]]]),
      items: [
        { lines: [], articles: ["第1条"], sends: [] },
        { lines: [2], articles: [], sends: [1] },
      ],
      start: [2],
    };
    assert.deepEqual(settledByWatching(world), { stays: [false, false], redo: [1, 2] });
  });
});
