import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles, splitSentences } from "../src/core/articles.js";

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
