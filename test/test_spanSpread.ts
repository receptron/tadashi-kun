import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  closeOpen,
  movedTogether,
  openFinder,
  shiftsOf,
  spanWaits,
} from "../src/core/spanSpread.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const RUNS = 300;
const MOST_LINES = 30;
const seed = seedFromEnv();
const linesFrom = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, offset) => from + offset);
const randomInt = (random: () => number, low: number, high: number): number =>
  low + Math.floor(random() * (high - low + 1));

describe(`movedTogether (seed ${seed})`, () => {
  it("agrees with checking every line, inside and outside the lines and for empty spans", () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach(() => {
      const size = randomInt(random, 0, MOST_LINES);
      const moved = Array.from({ length: size }, () =>
        random() < 0.2 ? undefined : randomInt(random, -2, 2),
      );
      const shifts = shiftsOf(moved);
      const from = randomInt(random, -2, size + 1);
      const to = randomInt(random, from - 2, size + 2);
      const shift = randomInt(random, -2, 2);
      const naive = linesFrom(from, to).every((line) => moved[line] === shift);
      assert.equal(
        movedTogether(shifts, from, to, shift),
        naive,
        JSON.stringify({ moved, from, to, shift }),
      );
    });
  });
});

describe(`openFinder and closeOpen (seed ${seed})`, () => {
  it("closes exactly the open lines of each span, whatever was closed before", () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach(() => {
      const size = randomInt(random, 0, MOST_LINES);
      const closed = new Set(linesFrom(0, size - 1).filter(() => random() < 0.3));
      const find = openFinder((line) => closed.has(line), size);
      Array.from({ length: 4 }).forEach(() => {
        const from = randomInt(random, -1, size);
        const to = randomInt(random, from - 1, size - 1);
        const expected = linesFrom(Math.max(from, 0), to).filter((line) => !closed.has(line));
        const found: number[] = [];
        closeOpen(find, { from, to }, (line) => {
          found.push(line);
          closed.add(line);
        });
        assert.deepEqual(found, expected);
        if (random() < 0.5) closed.add(randomInt(random, 0, Math.max(size - 1, 0)));
      });
      assert.equal(find(size), size);
    });
  });
});

const LONG_RUN = 2000;
const CHECKS_PER_LINE = 4;

describe("openFinder over a long closed run", () => {
  it("jumps over lines it has already passed instead of checking them again", () => {
    const checked = { count: 0 };
    const find = openFinder((line) => {
      checked.count += 1;
      return line < LONG_RUN - 1;
    }, LONG_RUN);
    Array.from({ length: LONG_RUN }).forEach((_, from) => assert.equal(find(from), LONG_RUN - 1));
    assert.ok(checked.count <= CHECKS_PER_LINE * LONG_RUN, `${checked.count} checks`);
  });
});

describe(`spanWaits (seed ${seed})`, () => {
  it("hands back every owner whose span holds a taken line, and no other", () => {
    const random = createRandom(seed);
    Array.from({ length: RUNS }).forEach(() => {
      const size = randomInt(random, 0, MOST_LINES);
      const waits = spanWaits(size);
      const spans = Array.from({ length: randomInt(random, 0, 8) }, (_, owner) => {
        const from = randomInt(random, -1, size);
        return { owner, span: { from, to: randomInt(random, from - 1, size) } };
      });
      spans.forEach(({ span, owner }) => waits.wait(span, owner));
      const taken = new Set<number>();
      const handed = new Set<number>();
      Array.from({ length: randomInt(random, 0, 6) }).forEach(() => {
        const line = randomInt(random, -1, size);
        taken.add(line);
        waits.take(line).forEach((owner) => handed.add(owner));
        const holding = spans.filter(({ span }) =>
          [...taken].some((at) => at >= 0 && at < size && at >= span.from && at <= span.to),
        );
        assert.deepEqual(
          [...handed].sort((a, b) => a - b),
          holding.map(({ owner }) => owner),
        );
      });
    });
  });

  it("hands nothing back for a line taken a second time", () => {
    const waits = spanWaits(8);
    waits.wait({ from: 2, to: 5 }, 7);
    assert.deepEqual(waits.take(3), [7]);
    assert.deepEqual(waits.take(3), []);
  });
});
