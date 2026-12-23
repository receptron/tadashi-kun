import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { splitArticles, type Article } from "../src/core/articles.js";
import { detectCandidates, type Tokenize } from "../src/core/detect.js";
import { candidatesToQuestions } from "../src/core/questions.js";
import { wordingCandidates } from "../src/core/wordingCandidates.js";
import { createTokenizer } from "../src/node/tokenizer.js";

const ARTICLE: Article = { label: "第1条", text: "" };

const asked = (sentence: string, kind: string): string[] =>
  wordingCandidates(ARTICLE, [sentence])
    .filter((candidate) => candidate.kind === kind)
    .map((candidate) => candidate.question);

const optionsOf = (sentence: string): string[] =>
  wordingCandidates(ARTICLE, [sentence])[0]?.options ?? [];

describe("conjunction scope candidates", () => {
  it("asks about two different connectors in one phrase", () => {
    assert.deepEqual(asked("申請書及び領収書又は証明書を提出する。", "conjunction_scope"), [
      "「申請書及び領収書又は証明書を提出する。」で、「及び」と「又は」は、どこまでを結びますか？",
    ]);
    [
      "旅費及び日当並びに宿泊料を支給する。",
      "A若しくはB又はCとする。",
      "A又はB及びCとする。",
    ].forEach((sentence) => assert.equal(asked(sentence, "conjunction_scope").length, 1, sentence));
  });

  it("does not ask about one connector, a repeated one, or connectors in different phrases", () => {
    [
      "売上又は費用を報告する。",
      "旅費及び日当及び宿泊料を支給する。",
      "社員及び契約社員は、出張又は研修のときに申請する。",
      "社員及び契約社員が出張又は研修をする。",
      "退職又は休職（以下この号及び次項において「退職等」という。）",
      "申請書及び領収書を出す。証明書又は写しを出す。",
    ].forEach((sentence) => assert.deepEqual(asked(sentence, "conjunction_scope"), [], sentence));
  });

  it("asks once per sentence however many connectors it has", () => {
    const sentence = "A及びB又はC並びにD若しくはEとする。";
    assert.equal(asked(sentence, "conjunction_scope").length, 1);
  });

  it("offers the two groupings, in the order the words are written", () => {
    assert.deepEqual(optionsOf("A及びB又はCとする。"), [
      "「及び」で結んだものを先にまとめる（AとBの両方、またはC）",
      "「又は」で結んだものを先にまとめる（Aと、BかCのどちらか）",
    ]);
    assert.deepEqual(optionsOf("A又はB及びCとする。"), [
      "「及び」で結んだものを先にまとめる（A、またはBとCの両方）",
      "「又は」で結んだものを先にまとめる（AかBのどちらかと、C）",
    ]);
  });

  it("reads 並びに and 又は as the larger break, as drafting rules do", () => {
    const larger = "「並びに」で大きく区切り、「及び」で結んだものをひとまとまりとして読む";
    assert.equal(optionsOf("A及びB並びにCとする。")[0], larger);
    assert.equal(optionsOf("A並びにB及びCとする。")[0], larger);
    assert.equal(
      optionsOf("A若しくはB又はCとする。")[0],
      "「又は」で大きく区切り、「若しくは」で結んだものをひとまとまりとして読む",
    );
  });
});

describe("defined term candidates", () => {
  it("finds an alias with and without its scope", () => {
    assert.deepEqual(
      asked("退職又は休職（以下この号及び次項において「退職等」という。）", "defined_term"),
      ["「退職等」は、この号及び次項の中では、ここで決めた意味で使いますか？"],
    );
    assert.deepEqual(asked("株式会社甲（以下「甲」という。）", "defined_term"), [
      "「甲」は、この文章の中では、ここで決めた意味で使いますか？",
    ]);
    assert.deepEqual(asked("この会社（以下、この規程において「会社」という。）", "defined_term"), [
      "「会社」は、この規程の中では、ここで決めた意味で使いますか？",
    ]);
  });

  it("finds a definition with and without its scope", () => {
    assert.deepEqual(
      asked("この規程において「出張」とは、勤務地を離れることをいう。", "defined_term"),
      ["「出張」は、この規程の中では、ここで決めた意味で使いますか？"],
    );
    assert.deepEqual(asked("「対象者」とは、正社員及び契約社員をいう。", "defined_term"), [
      "「対象者」は、この文章の中では、ここで決めた意味で使いますか？",
    ]);
  });

  it("does not take 以下, という or a quotation alone for a definition", () => {
    [
      "詳しくは以下のとおりとする。",
      "これを「申請」という人もいる。",
      "「申請」の欄に記入する。",
      "前条と同じとする。",
    ].forEach((sentence) => assert.deepEqual(asked(sentence, "defined_term"), [], sentence));
  });

  it("asks once per term in an article", () => {
    const twice = wordingCandidates(ARTICLE, [
      "株式会社甲（以下「甲」という。）",
      "甲の子会社（以下「甲」という。）",
    ]);
    assert.equal(twice.length, 1);
  });
});

const state: { tokenize: Tokenize } = { tokenize: () => [] };

before(async () => {
  state.tokenize = await createTokenizer();
});

describe("wording candidates in the detector", () => {
  it("reach the questions asked without a language model, with their article", () => {
    const text = [
      "第1条 「対象者」とは、正社員及び契約社員をいう。",
      "第2条 社員は、申請書及び領収書又は証明書を会社に提出する。",
    ].join("\n");
    const candidates = detectCandidates(splitArticles(text), state.tokenize);
    const found = candidates
      .filter(({ kind }) => kind === "defined_term" || kind === "conjunction_scope")
      .map((candidate) => `${candidate.articles.join(",")}:${candidate.kind}`);
    assert.deepEqual(found, ["第1条:defined_term", "第2条:conjunction_scope"]);
    const questions = candidatesToQuestions(candidates).map((question) => question.question);
    assert.ok(questions.includes("「対象者」は、この文章の中では、ここで決めた意味で使いますか？"));
  });
});
