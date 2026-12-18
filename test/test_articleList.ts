import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { articleListLines, visibleText } from "../src/core/articleList.js";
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
    assert.match(
      articleListLines(articles, false).at(-1) ?? "",
      /テキストで保存し直した.*表で決まりを書いた文章でなければ、PDF/,
    );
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

describe("visibleText", () => {
  it("shows characters that move the cursor or reorder text as their code", () => {
    assert.equal(visibleText("申請\r承認"), "申請<U+000D>承認");
    assert.equal(visibleText("申請\n承認"), "申請<U+000A>承認");
    assert.equal(visibleText("A\u061c-123"), "A<U+061C>-123");
    assert.equal(visibleText("a\u001b[2Kb\bc"), "a<U+001B>[2Kb<U+0008>c");
    assert.equal(
      visibleText("x\u202ey\u2066z\u200fw\u0085v\u0000"),
      "x<U+202E>y<U+2066>z<U+200F>w<U+0085>v<U+0000>",
    );
  });

  it("leaves ordinary text, tabs and full-width spaces as they are", () => {
    ["第1条　社員は出張できる。", "a\tb", "①（1）ｱ", "😀", ""].forEach((text) =>
      assert.equal(visibleText(text), text),
    );
  });

  it("stops at the edges of each range", () => {
    assert.equal(
      visibleText("\u0009\u0020\u007e\u00a0\u200d\u2029\u206a"),
      "\u0009\u0020\u007e\u00a0\u200d\u2029\u206a",
    );
    assert.equal(
      visibleText("\u001f\u007f\u009f\u200e\u202a\u2069"),
      "<U+001F><U+007F><U+009F><U+200E><U+202A><U+2069>",
    );
  });
});
