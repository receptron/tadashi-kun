import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lineCounter } from "../src/core/lineCounter.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const RUNS = 500;
const MAX_SIZE = 40;

describe("lineCounter", () => {
  const seed = seedFromEnv();
  it(`answers like a plain set of marked lines (seed ${seed})`, () => {
    const random = createRandom(seed);
    const below = (count: number): number => Math.floor(random() * count);
    Array.from({ length: RUNS }).forEach((_, run) => {
      const size = below(MAX_SIZE);
      const counter = lineCounter(size);
      const marked = new Set<number>();
      Array.from({ length: size }).forEach(() => {
        const line = below(size);
        if (!marked.has(line)) {
          marked.add(line);
          counter.mark(line);
        }
        const [from, to] = [below(size + 2) - 1, below(size + 2) - 1];
        const plain = [...marked].some((each) => each >= from && each <= to);
        assert.equal(counter.anyIn(from, to), plain, `seed ${seed} run ${run}: ${from}..${to}`);
      });
    });
  });

  it("finds nothing in an empty counter or an empty range", () => {
    assert.equal(lineCounter(0).anyIn(0, 0), false);
    const counter = lineCounter(3);
    counter.mark(1);
    assert.equal(counter.anyIn(2, 1), false);
    assert.equal(counter.anyIn(1, 1), true);
  });
});
