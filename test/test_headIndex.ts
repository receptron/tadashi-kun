import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { headsLabelled, headsNumbered } from "../src/core/headIndex.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const RUNS = 500;
const MOST_HEADS = 12;
const LABELS = ["第1条", "第2条", "第2条の2", "第3条", "第１条"];
const NUMBERS = [0, 1, 2, 3, Number.NaN];
const seed = seedFromEnv();
const random = createRandom(seed);
const pick = <T>(choices: readonly T[]): T => {
  const chosen = choices[Math.floor(random() * choices.length)];
  if (chosen === undefined) throw new Error("nothing to pick");
  return chosen;
};

type Indexed = { section: number; number: number; label: string };
const generated = (): Indexed[] =>
  Array.from({ length: Math.floor(random() * MOST_HEADS) }, () => ({
    section: pick([0, 1]),
    number: pick(NUMBERS),
    label: pick(LABELS),
  }));

const indexesWhere = (heads: Indexed[], keep: (head: Indexed) => boolean): number[] =>
  heads.flatMap((head, index) => (keep(head) ? [index] : []));

describe(`looking heads up (seed ${seed})`, () => {
  it("finds the same heads by section and number as looking through all of them", () => {
    Array.from({ length: RUNS }).forEach(() => {
      const heads = generated();
      const [section, number] = [pick([0, 1]), pick(NUMBERS)];
      const expected = indexesWhere(heads, (h) => h.section === section && h.number === number);
      assert.deepEqual(headsNumbered(heads, section, number), expected, JSON.stringify(heads));
    });
  });

  it("finds the same heads by label as looking through all of them", () => {
    Array.from({ length: RUNS }).forEach(() => {
      const heads = generated();
      const labels = [pick(LABELS), pick(LABELS)];
      const expected = indexesWhere(heads, (head) => labels.includes(head.label));
      assert.deepEqual(headsLabelled(heads, labels), expected, JSON.stringify(heads));
    });
  });
});
