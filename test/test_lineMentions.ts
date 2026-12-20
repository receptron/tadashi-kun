import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  articleMentions,
  articleOfLabel,
  lineMentions,
  lineOfLabel,
} from "../src/core/lineMentions.js";

describe("articleMentions", () => {
  it("reads one number however it is written", () => {
    const written = ["第2条", "第２条", "第二条", "第 2 条", "第　２　条"];
    written.forEach((text) =>
      assert.deepEqual(articleMentions(`${text}による例外`), [["第2条"]], text),
    );
  });

  it("gives a number after の both as a branch and as the article followed by words", () => {
    assert.deepEqual(articleMentions("第5条の2による"), [["第5条の2", "第5条"]]);
    assert.deepEqual(articleMentions("第5条 の 二による"), [["第5条の2", "第5条"]]);
    assert.deepEqual(articleMentions("第2条の3日以内"), [["第2条の3", "第2条"]]);
    assert.deepEqual(articleMentions("第2条の一部"), [["第2条の1", "第2条"]]);
  });

  it("reads a paragraph or item number after の as words, whole numerals only", () => {
    assert.deepEqual(articleMentions("第5条の2項"), [["第5条"]]);
    assert.deepEqual(articleMentions("第2条の12項"), [["第2条"]]);
    assert.deepEqual(articleMentions("第5条第2項"), [["第5条"]]);
  });

  it("finds every mention, larger kanji numbers too", () => {
    assert.deepEqual(articleMentions("第十二条と第百条と第千一条と第1条"), [
      ["第12条"],
      ["第100条"],
      ["第1001条"],
      ["第1条"],
    ]);
  });

  it("finds nothing in words without a numbered article", () => {
    ["", "はい", "第一に", "条件", "第条", "5条", "2行目"].forEach((text) =>
      assert.deepEqual(articleMentions(text), [], text),
    );
  });
});

describe("lineMentions", () => {
  it("reads a line number with full-width digits, kanji or a space", () => {
    assert.deepEqual(lineMentions("2行目と１２行目と三 行目と千二行目"), [2, 12, 3, 1002]);
  });

  it("finds nothing without 行目", () => {
    ["", "2行", "行目", "第2条"].forEach((text) => assert.deepEqual(lineMentions(text), [], text));
  });
});

describe("labels in the form of a mention", () => {
  it("reads an article label, and nothing else, as an article", () => {
    assert.equal(articleOfLabel("第3条"), "第3条");
    assert.equal(articleOfLabel("第三条"), "第3条");
    assert.equal(articleOfLabel("第5条の2"), "第5条の2");
    ["3行目", "①（3行目）", "", "第3条 本文"].forEach((label) =>
      assert.equal(articleOfLabel(label), null, label),
    );
  });

  it("reads the line number a label carries, and none from an article", () => {
    assert.equal(lineOfLabel("3行目"), 3);
    assert.equal(lineOfLabel("①（12行目）"), 12);
    assert.equal(lineOfLabel("(1)（4行目）"), 4);
    ["第3条", "", "行目"].forEach((label) => assert.equal(lineOfLabel(label), null, label));
  });
});
