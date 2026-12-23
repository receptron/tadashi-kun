import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Article } from "../src/core/articles.js";
import { definedTermCandidates } from "../src/core/definedTermCandidates.js";
import { candidatesToQuestions } from "../src/core/questions.js";

const LONG_TEXT_LENGTH = 200_000;
const LONG_TEXT_REPEATS = 5_000;
const LONG_TEXT_BUDGET_MS = 2_000;
const MANY_TERMS = 5_000;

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

  it("reads 単に and an unlisted scope shape", () => {
    assert.deepEqual(asked("退職（以下この条において単に「退職」という。）"), [
      question("退職", "この条"),
    ]);
    assert.deepEqual(asked("（以下この規程の第3章において「対象」という。）"), [
      question("対象", "書いてある範囲"),
    ]);
  });

  it("takes an alias only when nothing else stands between 以下 and the term", () => {
    [
      "これを「申請」という人もいる。",
      "以下のとおり（「申請」という。）",
      "金額が一万円以下の場合、「少額」という表示を付す。",
      "（金額は一万円以下）「少額」という表示を付す。",
    ].forEach((text) => assert.deepEqual(asked(text), [], text));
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
      ["本章においては、", "本章"],
      ["この章において、 ", "この章"],
      ["本則の規定にかかわらずこの章において", "この章"],
      ["この条及び同章において", "この条及び同章"],
      ["この規程で", "書いてある範囲"],
      ["２ ", "この文章"],
      ["（定義）", "この文章"],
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
});

describe("defined term candidates: repeats and long text", () => {
  it("asks once per term, keeping each distinct term, with the two answers", () => {
    const candidates = definedTermCandidates(
      article("「甲」とは、Aをいう。「乙」とは、Bをいう。「甲」とは、Cをいう。"),
    );
    assert.deepEqual(
      candidates.map(({ question: asking }) => asking),
      [question("甲", "この文章"), question("乙", "この文章")],
    );
    assert.equal(candidates[0]?.excerpt, "「甲」とは、Aをいう");
    assert.deepEqual(candidates[0]?.options, [
      "はい、ここで決めた意味で使う",
      "いいえ、指すものか使う範囲が違う（どう違うかを書き足す）",
    ]);
  });

  it("turns many distinct definitions into questions quickly", () => {
    const text = Array.from(
      { length: MANY_TERMS },
      (__unused, at) => `「用語${at}」とは、対象をいう。`,
    ).join("");
    const started = performance.now();
    assert.equal(candidatesToQuestions(definedTermCandidates(article(text))).length, MANY_TERMS);
    assert.ok(performance.now() - started < LONG_TEXT_BUDGET_MS);
  });

  it("stays fast on long text without a definition", () => {
    const started = performance.now();
    definedTermCandidates(article(`${"甲".repeat(LONG_TEXT_LENGTH)}。`));
    definedTermCandidates(article("以下".repeat(LONG_TEXT_LENGTH)));
    definedTermCandidates(article("「甲」とは".repeat(LONG_TEXT_REPEATS)));
    assert.ok(performance.now() - started < LONG_TEXT_BUDGET_MS);
  });
});
