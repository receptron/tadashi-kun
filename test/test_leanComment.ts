import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateLean } from "../src/core/lean.js";
import { commentText } from "../src/core/leanComment.js";
import type { Formalization } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { lit } from "./helpers.js";

const BREAKS = ["\n", "\r\n", "\r", "\v", "\f", "\u0085", "\u2028", "\u2029"];

describe("commentText", () => {
  it("puts every kind of line break on one line", () => {
    BREAKS.forEach((lineBreak) => assert.equal(commentText(`甲${lineBreak}乙`), "甲 乙"));
  });

  it("turns a run of breaks into one space", () => {
    assert.equal(commentText("甲\r\n\n\u2028乙"), "甲 乙");
  });

  it("leaves a one-line text and an empty text as they are", () => {
    assert.equal(commentText("日帰りの出張がある"), "日帰りの出張がある");
    assert.equal(commentText(""), "");
  });
});

const withProse = (conflicting: boolean): Formalization => ({
  entity: `出張${BREAKS.join("#eval 1")}`,
  predicates: [{ id: "A", label: "a" }],
  rules: [
    {
      id: "r1",
      article: "第1条",
      source: "甲",
      when: [],
      then: { kind: "all", literals: [lit("A")] },
    },
  ],
  assumptions: [
    { id: "s1", description: `例${BREAKS.join("#eval 2")}`, literals: [lit("A", !conflicting)] },
  ],
  limitations: [],
});

describe("generateLean with prose that holds line breaks", () => {
  [true, false].forEach((conflicting) => {
    it(`keeps the prose inside comments (${conflicting ? "a conflict" : "no conflict"})`, () => {
      const formalization = withProse(conflicting);
      const { source } = generateLean(formalization, analyze(formalization));
      const escaped = source
        .split(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/)
        .filter((line) => line.trimStart().startsWith("#eval"));
      assert.deepEqual(escaped, []);
      assert.match(source, /#eval 1/);
      if (conflicting) assert.match(source, /-- 例 #eval 2/);
    });
  });
});
