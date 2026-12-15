import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { answersForSections } from "../src/core/prompts.js";
import { stateSchema, type Answer } from "../src/core/state.js";

const answer = (...articles: string[]): Answer => ({
  questionId: articles.join("-") || "none",
  articles,
  question: "q",
  answer: "a",
});

const ids = (sections: Answer[][]): string[][] =>
  sections.map((answers) => answers.map((item) => item.questionId));

describe("answersForSections", () => {
  const articles = splitArticles("第1条 あ。\n第2条 い。\n第1条 う。\n1. え。");
  const sections = [articles.slice(0, 2), articles.slice(2)];

  it("gives each answer to the sections holding the lines it names", () => {
    assert.deepEqual(ids(answersForSections(sections, [answer("第2条"), answer("第1条")])), [
      ["第2条", "第1条"],
      ["第1条"],
    ]);
  });

  it("finds a line by the line number an older answer named", () => {
    const lineNote = articles[3]?.label.match(/（([0-9]+行目)）/)?.[1] ?? "";
    assert.deepEqual(ids(answersForSections(sections, [answer(lineNote)])), [[], [lineNote]]);
  });

  it("gives an answer naming no line to every section rather than to none", () => {
    const spelledOtherwise = [answer("第 1 条"), answer()];
    assert.deepEqual(ids(answersForSections(sections, spelledOtherwise)), [
      ["第 1 条", "none"],
      ["第 1 条", "none"],
    ]);
  });
});

describe("the saved half-made formula", () => {
  const formalizing = (sectionsDone: number) => ({
    version: 1,
    sourceFile: "x",
    answers: [],
    formalization: null,
    formalizing: {
      formalization: { entity: "x", predicates: [], rules: [], assumptions: [], limitations: [] },
      sectionsDone,
      sectionCount: 3,
    },
  });

  it("is read back when its count is possible", () => {
    assert.ok(stateSchema.safeParse(formalizing(3)).success);
  });

  it("is refused when it claims more sections done than there are", () => {
    assert.ok(!stateSchema.safeParse(formalizing(4)).success);
  });
});
