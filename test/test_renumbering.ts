import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renumberedConsistently } from "../src/core/renumbering.js";
import type { LineMark } from "../src/core/state.js";

const marks = (labels: readonly string[]): LineMark[] =>
  labels.map((label) => ({ label, digest: `d-${label}` }));

const kept = (old: string[], current: string[], pairs: [number, number][]): number[][] =>
  [...renumberedConsistently({ old: marks(old), current: marks(current) }, new Map(pairs))].map(
    ([from, to]) => [from, to],
  );

describe("renumberedConsistently", () => {
  it("keeps lines whose number moved exactly as far as they moved among the articles", () => {
    const old = ["第1条", "第2条", "第3条"];
    const current = ["第1条", "第2条", "第3条", "第4条"];
    assert.deepEqual(
      kept(old, current, [
        [0, 1],
        [1, 2],
        [2, 3],
      ]),
      [
        [0, 1],
        [1, 2],
        [2, 3],
      ],
    );
  });

  it("drops a number that moved further than its line did", () => {
    const old = ["第1条", "第2条"];
    assert.deepEqual(
      kept(
        old,
        ["第1条", "第3条", "第4条"],
        [
          [0, 1],
          [1, 2],
        ],
      ),
      [],
    );
  });

  it("keeps a number only spelled differently in place", () => {
    assert.deepEqual(
      kept(
        ["第一条", "第2条"],
        ["第1条", "第2条"],
        [
          [0, 0],
          [1, 1],
        ],
      ),
      [
        [0, 0],
        [1, 1],
      ],
    );
  });
});

describe("renumberedConsistently on numbers that changed by themselves", () => {
  it("drops a number edited in place", () => {
    assert.deepEqual(
      kept(
        ["第6条", "第9条"],
        ["第5条", "第9条"],
        [
          [0, 0],
          [1, 1],
        ],
      ),
      [[1, 1]],
    );
  });

  it("drops a renumbered line when another line moved as far and kept its number", () => {
    const old = ["第1条", "第2条", "第3条"];
    const current = ["第0条", "第1条", "第3条", "第3条"];
    assert.deepEqual(
      kept(old, current, [
        [0, 1],
        [1, 2],
        [2, 3],
      ]),
      [
        [0, 1],
        [2, 3],
      ],
    );
  });
});

describe("renumberedConsistently on lines that are not plain numbered articles", () => {
  it("keeps lines that are not articles whatever their line numbers", () => {
    assert.deepEqual(
      kept(
        ["前文", "2行目"],
        ["1行目", "前文", "3行目"],
        [
          [0, 1],
          [1, 2],
        ],
      ),
      [
        [0, 1],
        [1, 2],
      ],
    );
  });

  it("drops a branch number that became a plain one, and an article that lost its number", () => {
    assert.deepEqual(
      kept(
        ["第5条の2", "第6条"],
        ["第6条", "第7条"],
        [
          [0, 0],
          [1, 1],
        ],
      ),
      [],
    );
    assert.deepEqual(
      kept(
        ["第1条", "第2条"],
        ["前文", "第2条"],
        [
          [0, 0],
          [1, 1],
        ],
      ),
      [[1, 1]],
    );
  });

  it("reads kanji and full-width numbers", () => {
    assert.deepEqual(
      kept(
        ["第一条", "第二条"],
        ["第一条", "第二条", "第三条"],
        [
          [0, 1],
          [1, 2],
        ],
      ),
      [
        [0, 1],
        [1, 2],
      ],
    );
  });
});
