import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { lineDependencies, lineReferences, type Span } from "../src/core/lineDependencies.js";

const referencesOf = (text: string): Span[][][] => lineReferences(splitArticles(text));

const line = (index: number): Span => ({ from: index, to: index });

describe("lineReferences", () => {
  // The saved slots are compared by position, so the words as written come first and a repeat
  // found only once the spaces are joined is dropped.
  it("keeps the references as written first, then only the new ones found without spaces", () => {
    assert.deepEqual(lineReferences(splitArticles("第1条 本条と次 に掲げる者。")), [
      [[{ from: 0, to: 0 }], []],
    ]);
  });

  it("gives one slot per kind of reference, in order, then one per 第N条 mentioned", () => {
    const text = "第1条 支給する。\n第2条 次条及び前条並びに第3条に従う。\n第3条 精算する。";
    assert.deepEqual(referencesOf(text)[1], [[line(0)], [line(2)], [line(2)]]);
  });

  it("keeps a slot that names no line, empty, so its place in the order stays", () => {
    const text = "第1条 前条及び第9条に従う。\n第2条 精算する。";
    assert.deepEqual(referencesOf(text)[0], [[], []]);
  });

  it("gives a ただし on the first line an empty slot", () => {
    assert.deepEqual(referencesOf("ただし、私用は除く。\n第1条 支給する。")[0], [[]]);
  });

  it("does not read an article as its own 次条 when one more is the same number", () => {
    assert.deepEqual(referencesOf("第9007199254740992条 次条による。")[0], [[]]);
  });

  it("does not reach across 附則 for a 前条 by number", () => {
    assert.deepEqual(referencesOf("第1条 甲。\n附則\n第2条 前条による。")[2], [[]]);
  });

  it("counts 前各条 and 前N条 back only to the start of their own section", () => {
    assert.deepEqual(referencesOf("第1条 甲。\n附則\n第2条 乙。\n第3条 前各条による。")[3], [
      [line(2)],
    ]);
    assert.deepEqual(referencesOf("第1条 甲。\n附則\n第2条 乙。\n第3条 前2条による。")[3], [
      [line(2)],
    ]);
    const text = "第1条 甲。\n第2条 乙。\n第3条 丙。\n第4条 前2条による。";
    assert.deepEqual(referencesOf(text)[3], [[line(2), line(1)]]);
  });

  it("keeps two overlapping spans a 次条 names, in the order they were found", () => {
    const text = "第1条 次条による。\n第1条の2 甲。\n第2条 乙。";
    assert.deepEqual(referencesOf(text)[0], [[{ from: 1, to: 2 }, line(2)]]);
  });

  it("does not count the number a line opens its own article with", () => {
    const text = "第1条 支給する。\n第2条 第1条に従い精算する。";
    assert.deepEqual(referencesOf(text)[1], [[line(0)]]);
  });

  it("reads a head that may be a wrapped mention both ways", () => {
    const text = "第1条 支給する。\n第2条 前条に従い精算する。\n第2条の規定は私用に及ぶ。";
    const all = { from: 0, to: 2 };
    // 第2条の規定は… runs on from its number, so the break before it is not proved.
    assert.deepEqual(referencesOf(text), [[], [[all]], [[all]]]);
  });

  it("gives no slot to a line without references", () => {
    assert.deepEqual(referencesOf("第1条 支給する。\n第2条 精算する。"), [[], []]);
  });

  it("flattens the slots into the lines each line depends on", () => {
    const text =
      "第1条 支給する。\n国内は日当とする。\n第2条 前条及び第9条に従う。\n前各項の場合を除く。";
    const articles = splitArticles(text);
    assert.deepEqual(
      lineDependencies(articles),
      lineReferences(articles).map((slots) => slots.flat()),
    );
    assert.deepEqual(lineDependencies(articles)[2], [{ from: 0, to: 1 }]);
  });
});

describe("lineReferences on many sections", () => {
  // Counting back through every earlier section made each 前各条 cost the length of the text.
  const SECTIONS = 12000;
  const LIMIT_MS = 4000;

  it("reads a 前各条 in each of many 附則 without slowing down", () => {
    const text = Array.from(
      { length: SECTIONS },
      (_, index) => `附則\n第${index + 1}条 前各条の例による。`,
    ).join("\n");
    const started_ms = performance.now();
    const references = referencesOf(text);
    const elapsed_ms = performance.now() - started_ms;
    assert.deepEqual(references.at(-1), [[]]);
    assert.ok(elapsed_ms < LIMIT_MS, `${elapsed_ms} ms`);
  });
});
