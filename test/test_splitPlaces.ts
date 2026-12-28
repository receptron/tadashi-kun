import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Article } from "../src/core/articles.js";
import { splitQuestionText } from "../src/core/readingQuestions.js";
import type { ArticleSplit } from "../src/core/readingSplits.js";
import { isSplitAnswer, sectionAnswers, splitWhere } from "../src/core/splitPlaces.js";
import type { Answer } from "../src/core/state.js";

const line = (label: string, text: string): Article => ({ label, text });
const SECTIONS: Article[][] = [
  [line("第1条", "甲"), line("第2条", "乙")],
  [line("第1条", "丙")],
  [line("第3条", "丁")],
];
const DOCUMENT = SECTIONS.flat();
const split = (place: ArticleSplit["place"], article = "第1条"): ArticleSplit => ({
  article,
  place,
  groups: [],
});
const answer = (question: string, articles: string[] = ["第1条"]): Answer => ({
  questionId: "q1",
  articles,
  question,
  answer: "a",
});
const route = (answers: Answer[]) => sectionAnswers(SECTIONS, answers).map((list) => list.length);

describe("splitWhere", () => {
  it("counts a repeated number over the whole document and quotes the line", () => {
    const section = { articles: SECTIONS[1] ?? [], document: DOCUMENT, offset: 2 };
    assert.deepEqual(splitWhere(split({ kind: "line", index: 0 }), section), {
      note: "（2つ目の第1条）",
      quoted: "丙",
      grouped: false,
    });
  });

  it("adds nothing for a number written once", () => {
    const section = { articles: SECTIONS[0] ?? [], document: DOCUMENT, offset: 0 };
    assert.equal(splitWhere(split({ kind: "line", index: 1 }, "第2条"), section).note, "");
  });

  it("names every same-numbered line of the section and quotes none when grouped", () => {
    const lines = [line("第1条", "甲"), line("第1条", "乙")];
    const section = { articles: lines, document: lines, offset: 0 };
    assert.deepEqual(splitWhere(split({ kind: "grouped" }), section), {
      note: "（1つ目の第1条）（2つ目の第1条）",
      quoted: null,
      grouped: true,
    });
  });

  it("quotes nothing for a number outside the section, or a line index past its end", () => {
    const section = { articles: SECTIONS[2] ?? [], document: DOCUMENT, offset: 3 };
    assert.equal(splitWhere(split({ kind: "outside" }, "第9条"), section).quoted, null);
    assert.equal(splitWhere(split({ kind: "line", index: 5 }), section).quoted, null);
  });
});

describe("sectionAnswers", () => {
  it("sends a comparison's answer about one line only to that line's section", () => {
    const where = { note: "（2つ目の第1条）", quoted: null, grouped: false };
    assert.deepEqual(route([answer(splitQuestionText("第1条", where))]), [0, 1, 0]);
  });

  it("leaves other answers, and a comparison without a note, where they were routed", () => {
    assert.deepEqual(route([answer("（2つ目の第1条）について")]), [1, 1, 0]);
    assert.deepEqual(route([answer(splitQuestionText("第1条"))]), [1, 1, 0]);
  });

  it("leaves an answer whose note names a line no longer there where it was routed", () => {
    const where = { note: "（5つ目の第1条）", quoted: null, grouped: false };
    assert.deepEqual(route([answer(splitQuestionText("第1条", where))]), [1, 1, 0]);
  });

  it("routes nothing when there is nothing", () => {
    assert.deepEqual(sectionAnswers([], []), []);
    assert.equal(isSplitAnswer({ questionId: "", articles: [], question: "", answer: "" }), false);
    assert.deepEqual(route([]), [0, 0, 0]);
  });
});
