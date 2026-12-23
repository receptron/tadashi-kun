import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { detectCandidates, type Tokenize } from "../src/core/detect.js";
import { createTokenizer } from "../src/node/tokenizer.js";

const state: { tokenize: Tokenize } = { tokenize: () => [] };

before(async () => {
  state.tokenize = await createTokenizer();
});

const excerptsOf = (text: string, kind: string): string[] =>
  detectCandidates(splitArticles(`第1条 ${text}`), state.tokenize)
    .filter((candidate) => candidate.kind === kind)
    .map((candidate) => candidate.excerpt);

describe("what sets something aside (exception)", () => {
  it("asks about the written exceptions", () => {
    assert.deepEqual(excerptsOf("社長が認めた場合は、この限りでない。", "exception"), [
      "この限りでない",
    ]);
    assert.deepEqual(excerptsOf("前項の場合は、その限りではない。", "exception"), [
      "その限りではない",
    ]);
    assert.deepEqual(excerptsOf("日帰りを除き、申請する。", "exception"), ["除き"]);
    assert.deepEqual(excerptsOf("申請する。ただし、日帰りは申請しない。", "exception"), ["ただし"]);
  });

  it("does not take 「できる限り」 or 「限りなく」 for an exception", () => {
    assert.deepEqual(excerptsOf("利用者はできる限り正確な情報を登録する。", "exception"), []);
    assert.deepEqual(excerptsOf("限りなく早く報告する。", "exception"), []);
  });
});

describe("what allows something (permission)", () => {
  it("asks about 「できる」 however the sentence ends it", () => {
    assert.deepEqual(excerptsOf("当社は料金を変更することができる。", "permission"), [
      "ことができる",
    ]);
    assert.deepEqual(excerptsOf("当社は料金を変更できるものとする。", "permission"), [
      "できるものとする",
    ]);
    assert.deepEqual(excerptsOf("社員は休暇を取得できる。", "permission"), ["できる"]);
  });

  it("does not take 「できる限り」「できるだけ」「できない」 for a permission", () => {
    assert.deepEqual(excerptsOf("利用者はできる限り正確な情報を登録する。", "permission"), []);
    assert.deepEqual(excerptsOf("できるだけ早く報告する。", "permission"), []);
    assert.deepEqual(excerptsOf("社員は休暇を取得できない。", "permission"), []);
  });
});

describe("what is left to someone's judgement (discretion)", () => {
  it("asks when 「ことがある」 happens", () => {
    assert.deepEqual(excerptsOf("当社は利用を停止することがある。", "discretion"), ["ことがある"]);
    assert.deepEqual(excerptsOf("会社は社員を懲戒することがある。", "discretion"), ["ことがある"]);
  });

  it("does not ask when nothing is left to judgement", () => {
    assert.deepEqual(excerptsOf("当社は利用を停止する。", "discretion"), []);
    assert.deepEqual(excerptsOf("", "discretion"), []);
  });
});
