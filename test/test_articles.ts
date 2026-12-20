import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticleLines, splitArticles, splitSentences } from "../src/core/articles.js";

describe("splitArticles", () => {
  it("reads article numbers in several forms", () => {
    const articles = splitArticles("第1条 出張する。\n第十二条　休む。\n第３条の２ 届け出る。");
    assert.deepEqual(
      articles.map((article) => article.label),
      ["第1条", "第十二条", "第３条の２"],
    );
    assert.equal(articles[1].text, "休む。");
  });

  it("labels lines without an article number by line, and skips blank lines", () => {
    assert.deepEqual(splitArticles("\n社員は出張する。\r\n\n"), [
      { label: "1行目", text: "社員は出張する。" },
    ]);
  });

  it("uses an item number at the start of a line, with the line to keep it unique", () => {
    const text = "手順\n1. 申請する。\n（２）承認する。\n① 届け出る。\n1) 戻す。\n10．終える。";
    assert.deepEqual(splitArticles(text), [
      { label: "1行目", text: "手順" },
      { label: "1.（2行目）", text: "申請する。", line: "1. 申請する。" },
      { label: "（２）（3行目）", text: "承認する。", line: "（２）承認する。" },
      { label: "①（4行目）", text: "届け出る。", line: "① 届け出る。" },
      { label: "1)（5行目）", text: "戻す。", line: "1) 戻す。" },
      { label: "10．（6行目）", text: "終える。", line: "10．終える。" },
    ]);
  });

  it("reads an item number written right before a number", () => {
    assert.deepEqual(
      splitArticles("1)3日以内に出す。\n(2)5日。\n（３）６日。").map((article) => article.label),
      ["1)（1行目）", "(2)（2行目）", "（３）（3行目）"],
    );
    assert.deepEqual(splitArticles("(10) 申請する。"), [
      { label: "(10)（1行目）", text: "申請する。", line: "(10) 申請する。" },
    ]);
    assert.deepEqual(
      splitArticles("１．準備する。\n２）確かめる。\n１．５倍を払う。\n② 送る。\n⑳ 終える。").map(
        (article) => article.label,
      ),
      ["１．（1行目）", "２）（2行目）", "3行目", "②（4行目）", "⑳（5行目）"],
    );
  });

  it("does not read a number, a bare item mark or an article as an item", () => {
    assert.deepEqual(
      splitArticles("1.5倍とする。\n1.\n第1条 1. 申請する。\n2024年に改める。").map(
        (article) => article.label,
      ),
      ["1行目", "2行目", "第1条", "4行目"],
    );
  });

  it("keeps line labels in the form the source digest is built from", () => {
    assert.deepEqual(splitArticleLines("1. 申請する。\n第2条 承認する。"), [
      { label: "1行目", text: "1. 申請する。" },
      { label: "第2条", text: "承認する。" },
    ]);
  });

  it("returns nothing for empty text", () => {
    assert.deepEqual(splitArticles(""), []);
    assert.deepEqual(splitArticles("   \n \n"), []);
  });
});

describe("splitSentences", () => {
  it("splits after each period and keeps the period", () => {
    assert.deepEqual(splitSentences("申請する。承認する。"), ["申請する。", "承認する。"]);
  });

  it("keeps a sentence without a final period", () => {
    assert.deepEqual(splitSentences("申請する"), ["申請する"]);
    assert.deepEqual(splitSentences(""), []);
  });
});

describe("splitArticles: a number that runs into its sentence", () => {
  it("marks 第N条 followed directly by words, and not a heading", () => {
    const read = splitArticles(
      "第5条に違反した者を違反者という。\n第5条 本文。\n第6条（目的）本文。\n第7条\n第8条の規定による。\n第9条 及び第10条による。",
    );
    assert.deepEqual(
      read.map((article) => [article.label, article.numberInText === true]),
      [
        ["第5条", true],
        ["第5条", false],
        ["第6条", false],
        ["第7条", false],
        ["第8条", true],
        ["第9条", true],
      ],
    );
  });

  it("reads a heading only in its plain forms", () => {
    const lines: [string, boolean][] = [
      ["第1条", false],
      ["第1条 社員は申請する。", false],
      ["第1条（目的）社員は申請する。", false],
      ["第1条（目的）この規程は定める。", true],
      ["第1条 から第8条まで", true],
      ["第1条 乃至第8条", true],
      ["第1条 1項に違反した者", true],
      ["第1条 （目的）", false],
      ["第1条（第2項を除く。）に違反した者", true],
      ["第1条（目的）に違反した者", true],
      ["第1条 第2項に違反した者", true],
      ["第1条  に違反した者", true],
      ["第1条　及び第2条", true],
      ["第1条社員は申請する。", true],
    ];
    lines.forEach(([line, inText]) =>
      assert.equal(splitArticles(line)[0]?.numberInText === true, inText, line),
    );
  });
});
