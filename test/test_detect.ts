import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { actorOptions, detectCandidates, mainVerb, type Tokenize } from "../src/core/detect.js";
import { createTokenizer } from "../src/node/tokenizer.js";
import { examplePath } from "./helpers.js";

const state: { tokenize: Tokenize } = { tokenize: () => [] };

const kinds = (text: string): string[] =>
  detectCandidates(splitArticles(text), state.tokenize).map(
    (candidate) => `${candidate.articles.join(",")}:${candidate.kind}`,
  );

describe("detectCandidates with the real tokenizer", () => {
  before(async () => {
    state.tokenize = await createTokenizer();
  });

  it("finds the ambiguities in the example rules", () => {
    const found = kinds(readFileSync(examplePath("出張規程.txt"), "utf8"));
    assert.ok(found.includes("第1条:missing_subject"));
    assert.ok(found.includes("第1条:missing_recipient"));
    assert.ok(found.includes("第3条:permission"));
    assert.ok(!found.includes("第3条:missing_subject"), "「要する」は誰がするかを聞く動詞ではない");
    assert.ok(!found.includes("第2条:missing_recipient"), "受け身の「申請された」で相手を聞かない");
  });

  it("does not ask for a subject or recipient that is written", () => {
    assert.deepEqual(kinds("第1条 社員は、出張する前に上長へ申請する。"), []);
  });

  it("tells obligation apart from negation", () => {
    assert.deepEqual(kinds("第1条 従業員は全員、研修に参加しなければならない。"), []);
    assert.ok(kinds("第1条 社員は全員、休日に出勤しない。").includes("第1条:negation_scope"));
  });

  it("finds hedges and exceptions", () => {
    const found = kinds(
      "第1条 経費は、原則として翌月に精算する。\n第2条 ただし、社長が認めた場合はこの限りでない。",
    );
    assert.ok(found.includes("第1条:hedge"));
    assert.ok(found.includes("第2条:exception"));
  });

  it("finds vague deadlines, vague amounts and open lists", () => {
    const found = kinds(
      "第1条 社員は速やかに上長へ報告する。\n第2条 会社は旅費をおおむね支給する。\n第3条 社員は交通費等を精算する。",
    );
    assert.ok(found.includes("第1条:vague_deadline"));
    assert.ok(found.includes("第2条:vague_quantity"));
    assert.ok(found.includes("第3条:open_list"));
  });

  it("does not read 等 inside a word as an open list", () => {
    const found = kinds("第1条 会社は社員を平等に扱う。\n第2条 会社は同等の手当を払う。");
    assert.ok(!found.some((kind) => kind.endsWith(":open_list")));
  });

  it("counts the parties of a contract as subjects", () => {
    assert.deepEqual(kinds("第1条 甲は、乙に業務の結果を報告する。"), []);
    assert.ok(kinds("第1条 業務の結果を報告する。").includes("第1条:missing_subject"));
  });

  it("returns nothing for empty text, text without verbs, and text in another language", () => {
    assert.deepEqual(kinds(""), []);
    assert.deepEqual(kinds("第1条 旅費規程。"), []);
    assert.deepEqual(kinds("Employees must apply in advance."), []);
  });

  it("finds the main verb, preferring the last one", () => {
    assert.equal(mainVerb(state.tokenize("出張する場合は、事前に申請する。")), "申請する");
    assert.equal(mainVerb(state.tokenize("旅費規程。")), null);
  });
});

describe("actorOptions", () => {
  it("offers the actors named in the text, two to four of them", () => {
    assert.deepEqual(actorOptions("社員は上長へ申請する。"), ["社員", "上長"]);
    assert.deepEqual(actorOptions("出張する。"), ["会社", "本人"]);
    assert.deepEqual(actorOptions("社員"), ["社員", "会社"]);
    assert.equal(actorOptions("社員 従業員 職員 上長 所属長 会社").length, 4);
  });
});
