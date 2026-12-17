import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { articleListLines } from "../src/core/articleList.js";
import { renderedLine, splitArticles } from "../src/core/articles.js";

describe("articleListLines", () => {
  const articles = splitArticles(
    "第1条 社員は出張できる。\n1. 事前に申請する。\n\n2. 上司が認める。\n",
  );

  it("lists every article exactly as the language model is given it, with the count", () => {
    const lines = articleListLines(articles, true);
    assert.equal(lines[1], "ファイルから読み取った条文（3 件）:");
    assert.deepEqual(
      lines.slice(2, 5),
      articles.map((article) => `  ${renderedLine(article)}`),
    );
    assert.deepEqual(lines.slice(2, 5), [
      "  第1条 社員は出張できる。",
      "  1.（2行目） 事前に申請する。",
      "  2.（3行目） 上司が認める。",
    ]);
  });

  it("tells the reader to answer no only when there is a question to answer", () => {
    assert.match(articleListLines(articles, true).at(-1) ?? "", /「いいえ」と答えて/);
    assert.doesNotMatch(articleListLines(articles, false).at(-1) ?? "", /いいえ/);
    assert.match(articleListLines(articles, false).at(-1) ?? "", /PDF かテキストで保存し直した/);
  });

  it("says plainly when nothing was read, in either mode", () => {
    [true, false].forEach((willSend) =>
      assert.deepEqual(articleListLines([], willSend), [
        "",
        "ファイルから条文を一つも読み取れませんでした。",
      ]),
    );
  });

  it("keeps a line that only looks like a number as one article", () => {
    const lines = articleListLines(splitArticles("1.5倍を支給する。"), false);
    assert.deepEqual(lines.slice(1, 3), [
      "ファイルから読み取った条文（1 件）:",
      "  1行目 1.5倍を支給する。",
    ]);
  });
});
