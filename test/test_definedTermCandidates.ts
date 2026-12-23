import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Article } from "../src/core/articles.js";
import { definedTermCandidates } from "../src/core/definedTermCandidates.js";

const LONG_TEXT_LENGTH = 200_000;
const LONG_TEXT_REPEATS = 5_000;
const LONG_TEXT_BUDGET_MS = 2_000;

const article = (text: string): Article => ({ label: "第1条", text });

const asked = (text: string): string[] =>
  definedTermCandidates(article(text)).map(({ question }) => question);

const question = (term: string, scope: string): string =>
  `「${term}」は、${scope}の中では、ここで決めた意味で使いますか？`;

describe("defined term candidates: aliases", () => {
  it("reads the scope written between 以下 and the term", () => {
    assert.deepEqual(asked("退職又は休職（以下この号及び次項において「退職等」という。）"), [
      question("退職等", "この号及び次項"),
    ]);
    assert.deepEqual(asked("この会社（以下、この規程において「会社」という。）"), [
      question("会社", "この規程"),
    ]);
    assert.deepEqual(asked("出張（以下この章において、「対象出張」という。）"), [
      question("対象出張", "この章"),
    ]);
    assert.deepEqual(asked("株式会社甲（以下「甲」という。）"), [question("甲", "この文章")]);
  });

  it("does not take という without 以下 in the same parenthesis", () => {
    assert.deepEqual(asked("これを「申請」という人もいる。"), []);
    assert.deepEqual(asked("以下のとおり（「申請」という。）"), []);
  });
});

describe("defined term candidates: definitions", () => {
  it("reads only the scope word before において", () => {
    const definition = "「出張」とは、勤務地を離れることをいう。";
    [
      ["この規程において", "この規程"],
      ["この章において、", "この章"],
      ["（定義）この規程において", "この規程"],
      ["第2項の規定にかかわらず本章において", "本章"],
      ["前項の場合において", "書いてある範囲"],
      ["", "この文章"],
    ].forEach(([prefix, scope]) =>
      assert.deepEqual(asked(`${prefix}${definition}`), [question("出張", scope)], prefix),
    );
  });

  it("reads past a parenthesis that holds its own sentence or its own をいう", () => {
    const candidates = definedTermCandidates(
      article(
        "「職員」とは、社員（役員を除く。）をいう。「対象者」とは、社員（正社員をいう。）及び役員をいう。",
      ),
    );
    assert.deepEqual(
      candidates.map(({ excerpt }) => excerpt),
      [
        "「職員」とは、社員（役員を除く。）をいう",
        "「対象者」とは、社員（正社員をいう。）及び役員をいう",
      ],
    );
  });

  it("does not take a quotation or とは without をいう in the same sentence", () => {
    [
      "「申請」とは何か。次の条で定めるものをいう。",
      "「申請」の欄に記入する。",
      "詳しくは以下のとおりとする。",
    ].forEach((text) => assert.deepEqual(asked(text), [], text));
  });

  it("asks once per term, keeping each distinct term, with the two answers", () => {
    const candidates = definedTermCandidates(
      article("「甲」とは、Aをいう。「乙」とは、Bをいう。「甲」とは、Cをいう。"),
    );
    assert.deepEqual(
      candidates.map(({ question: asking }) => asking),
      [question("甲", "この文章"), question("乙", "この文章")],
    );
    assert.deepEqual(candidates[0]?.options, [
      "はい、ここで決めた意味で使う",
      "いいえ、指すものか使う範囲が違う（どう違うかを書き足す）",
    ]);
  });

  it("stays fast on long text without a definition", () => {
    const started = performance.now();
    definedTermCandidates(article(`${"甲".repeat(LONG_TEXT_LENGTH)}。`));
    definedTermCandidates(article("以下".repeat(LONG_TEXT_LENGTH)));
    definedTermCandidates(article("「甲」とは".repeat(LONG_TEXT_REPEATS)));
    assert.ok(performance.now() - started < LONG_TEXT_BUDGET_MS);
  });
});
