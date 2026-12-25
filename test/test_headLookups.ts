import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { lineReferences } from "../src/core/lineDependencies.js";

const ARTICLES = 32000;
const BUDGET_MS = 8000;

const timed = (words: string): { elapsed: number; slots: number } => {
  const lines = Array.from({ length: ARTICLES }, (_, index) => `第${index + 1}条 ${words}`);
  const articles = splitArticles(lines.join("\n"));
  const started = performance.now();
  const slots = lineReferences(articles).flat().length;
  return { elapsed: performance.now() - started, slots };
};

describe("finding the articles a line names", () => {
  it("reads 次条 on every article in time, without looking through every heading each time", () => {
    const { elapsed, slots } = timed("次条による。");
    assert.equal(slots, ARTICLES);
    assert.ok(elapsed < BUDGET_MS, `${Math.round(elapsed)}ms`);
  });

  it("reads a 第N条 on every article in time", () => {
    const { elapsed, slots } = timed("第1条による。");
    assert.equal(slots, ARTICLES);
    assert.ok(elapsed < BUDGET_MS, `${Math.round(elapsed)}ms`);
  });
});
