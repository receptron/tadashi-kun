import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  articleMentions,
  articleOfLabel,
  lineMentions,
  lineOfLabel,
  unreadableReference,
  withoutExcerpts,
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

  it("reads a paragraph or item after the article as part of the article", () => {
    assert.deepEqual(articleMentions("第16条2項と第8条 第2項 第1号"), [["第16条"], ["第8条"]]);
    assert.deepEqual(articleMentions("第2条の2項"), [["第2条"]]);
  });

  it("reads a paragraph or item number after の as words, whole numerals only", () => {
    assert.deepEqual(articleMentions("第5条の2項"), [["第5条"]]);
    // The digits may also be a branch and then the paragraph (第2条の1 第2項).
    assert.deepEqual(articleMentions("第2条の12項"), [["第2条"], ["第2条の1", "第2条"]]);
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

describe("unreadableReference", () => {
  it("finds references that cannot be followed to one line", () => {
    [
      "前条と同じ",
      "次項による",
      "同号のとおり",
      "本条の例外",
      "2条と同じ",
      "５ 項による",
      "第2項による",
      "第2、3条による",
      "第2条から第5条まで",
      "第2条～第5条",
      "第2項の（第1号）",
      "第8条の5条による",
      "「前項」と同じく前条による",
      "第1条第2項から第3条まで",
      "第16条2項の「前項に違反する事実」には",
      "第1条の2～第3条",
      "第1条は書式だけ。承認者は第2項に合わせる。",
      "前条例外規定を準用する",
      "次条件による",
      "前二条例による",
      "前各条例による",
    ].forEach((text) => assert.equal(unreadableReference(text), true, text));
  });

  it("lets ordinary words and fully written references pass", () => {
    [
      "",
      "はい",
      "条件は同じ",
      "事項は省略",
      "条例による",
      "第2条と同じ",
      "第２条と第5条の2による",
      "3行目と同じ",
      "民法第709条による",
      "第2条第2項と同じ",
      "第8条第2項第1号による",
      "第8条第2項の守るべき事項の1つ目（第1号）",
      "翌月の第1営業日まで",
      "同一条件で",
      "全3項目が必須",
      "第3項目まで記入",
      "第2種会員だけ",
    ].forEach((text) => assert.equal(unreadableReference(text), false, text));
  });
});

describe("withoutExcerpts", () => {
  const isExcerpt = (quoted: string): boolean => quoted === "前項に違反する事実";

  it("removes only the quotations the predicate accepts", () => {
    assert.equal(
      withoutExcerpts("「前項に違反する事実」とは「前条と同じ」か", isExcerpt),
      "とは「前条と同じ」か",
    );
    assert.equal(withoutExcerpts("『前項に違反する事実』の例", isExcerpt), "の例");
  });

  it("keeps empty quotations and text with no quotation", () => {
    assert.equal(
      withoutExcerpts("「」と前条", () => true),
      "「」と前条",
    );
    assert.equal(
      withoutExcerpts("前条と同じ", () => true),
      "前条と同じ",
    );
  });
});
