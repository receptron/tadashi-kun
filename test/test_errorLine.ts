import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { errorLine } from "../src/core/errorLine.js";
import { urlsCutToOriginAndPath } from "../src/core/urlsInText.js";

describe("urlsCutToOriginAndPath", () => {
  const cases: [string, string, string][] = [
    ["no URL", "接続できませんでした", "接続できませんでした"],
    ["a query", "to https://h.example/v1?sig=SIGNED done", "to https://h.example/v1 done"],
    ["a user part", "to https://u:p@h.example/v1 done", "to https://h.example/v1 done"],
    ["a fragment", "see https://h.example/a#SECRETFRAG", "see https://h.example/a"],
    ["a full stop after it", "https://h.example/v1?k=S。次へ", "https://h.example/v1。次へ"],
    ["kana after it", "https://h.example/v1?k=Sを確かめる", "https://h.example/v1を確かめる"],
    ["a full-width bracket", "（https://h.example/v1?k=S）", "（https://h.example/v1）"],
    ["a URL it cannot read", "to http://[bad]/x?k=S done", "to （URL） done"],
    [
      "two URLs",
      "a http://x.example/?a=1 b https://y.example/p?b=2",
      "a http://x.example/ b https://y.example/p",
    ],
  ];
  cases.forEach(([name, text, shown]) => {
    it(`handles ${name}`, () => assert.equal(urlsCutToOriginAndPath(text), shown));
  });

  it("cuts a query whose values were percent-encoded from Japanese", () => {
    assert.equal(
      urlsCutToOriginAndPath("to https://h.example/v1?k=%E7%A7%98%E5%AF%86 x"),
      "to https://h.example/v1 x",
    );
  });
});

describe("errorLine", () => {
  it("prints the message of an error, with its URLs cut", () => {
    assert.equal(
      errorLine(new Error("失敗しました: https://h.example/v1?sig=SIGNED")),
      "エラー: 失敗しました: https://h.example/v1\n",
    );
  });

  it("prints what was thrown when it is not an error", () => {
    assert.equal(errorLine("壊れました"), "エラー: 壊れました\n");
    assert.equal(errorLine(undefined), "エラー: undefined\n");
    assert.equal(errorLine({ toString: () => "x?" }), "エラー: x?\n");
  });

  it("keeps a message without a URL as it is", () => {
    assert.equal(errorLine(new Error("")), "エラー: \n");
    assert.equal(errorLine(new Error("読めません。.docx に")), "エラー: 読めません。.docx に\n");
  });
});
