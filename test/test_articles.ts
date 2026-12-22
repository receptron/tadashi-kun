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

describe("statute paragraph and item numbers", () => {
  it("reads a statute's paragraph and item numbers followed by a space", () => {
    const text =
      "第1条 届け出る。\n２ 前項の届出は書面で行う。\n一 出張の目的\n二十一　出張の期間\n3 前項に該当する者";
    assert.deepEqual(splitArticles(text), [
      { label: "第1条", text: "届け出る。" },
      {
        label: "２（2行目）",
        text: "前項の届出は書面で行う。",
        line: "２ 前項の届出は書面で行う。",
      },
      { label: "一（3行目）", text: "出張の目的", line: "一 出張の目的" },
      { label: "二十一（4行目）", text: "出張の期間", line: "二十一　出張の期間" },
      { label: "3（5行目）", text: "前項に該当する者", line: "3 前項に該当する者" },
    ]);
  });

  it("does not read a quantity, a long number or a numeral without a space as an item", () => {
    assert.deepEqual(
      splitArticles(
        "1 月 1 日から施行する。\n3 名以上で行う。\n100 円を払う。\n一部を改める。\n2\n二十二万円\n10 ％を引く。\n123 申請する。",
      ).map((article) => article.label),
      ["1行目", "2行目", "3行目", "4行目", "5行目", "6行目", "7行目", "8行目"],
    );
  });
});
