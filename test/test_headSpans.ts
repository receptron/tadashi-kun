import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { lineDependencies } from "../src/core/lineDependencies.js";

// Lines are written with / between them, so each case reads as one line of text.
const dependenciesOf = (text: string) =>
  lineDependencies(splitArticles(text.split("/").join("\n")));

describe("how far an article runs", () => {
  it("runs past a doubtful head to the next plain one", () => {
    assert.deepEqual(dependenciesOf("第1条 甲。/第2条　）甲。/第3条　第1条による。")[2], [
      { from: 0, to: 1 },
    ]);
  });

  it("stops where its section ends", () => {
    assert.deepEqual(dependenciesOf("第1条 甲。/２ 乙。/附則/第2条 第1条による。")[3], [
      { from: 0, to: 1 },
    ]);
  });
});

// Each line names every article with the number it mentions, so the work grows with the lines times
// the articles named; working out each article's span again for every line made it far slower.
const MANY_LINES = 2000;
const BUDGET_MS = 10_000;

describe("the spans handed out", () => {
  it("are separate objects, so changing one leaves another line's alone", () => {
    const dependencies = dependenciesOf("第1条 甲。/第2条 第1条による。/第3条 第1条による。");
    const first = dependencies[1]?.[0];
    assert.ok(first !== undefined);
    first.to = 9;
    assert.deepEqual(dependencies[2], [{ from: 0, to: 0 }]);
  });
});

describe("many lines naming the same article", () => {
  it("are read in time", () => {
    const articles = splitArticles(`第1条 甲。\n${"第1条を\n".repeat(MANY_LINES)}`);
    const started = performance.now();
    lineDependencies(articles);
    assert.ok(performance.now() - started < BUDGET_MS);
  });
});
