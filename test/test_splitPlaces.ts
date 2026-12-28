import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Article } from "../src/core/articles.js";
import type { ArticleSplit } from "../src/core/readingSplits.js";
import { answersForSections } from "../src/core/prompts.js";
import {
  isSplitAnswer,
  sectionAnswers,
  sentAnswers,
  unplacedAnswers,
  unplacedLine,
  splitQuestionText,
  splitWhere,
} from "../src/core/splitPlaces.js";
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

describe("sentAnswers", () => {
  it("names the section's own line in the copy it sends, and leaves the rest alone", () => {
    const where = { note: "（2つ目の第1条）", grouped: false };
    const compared = answer(splitQuestionText("第1条", where));
    const ordinary = answer("第1条とは？");
    const section = { articles: SECTIONS[1] ?? [], document: DOCUMENT, offset: 2 };
    const [sent, plain] = sentAnswers(section, [compared, ordinary]);
    assert.match(sent?.question ?? "", /^第1条（2つ目の第1条、この区切りの条文の1行目）は、/);
    assert.equal(plain, ordinary);
    const elsewhere = { articles: SECTIONS[0] ?? [], document: DOCUMENT, offset: 0 };
    assert.deepEqual(sentAnswers(elsewhere, [compared]), []);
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

  it("sends an answer whose note names a line no longer there nowhere, and lists it", () => {
    const where = { note: "（5つ目の第1条）", grouped: false };
    const stale = answer(splitQuestionText("第1条", where));
    assert.deepEqual(route([stale]), [0, 0, 0]);
    assert.deepEqual(unplacedAnswers(SECTIONS, [stale, answer("第1条とは？")]), [stale]);
    assert.match(unplacedLine([stale]), /第1条についての答えは、指している行が今の文章にない/);
  });

  it("routes a question that only ends like a comparison as answers always were", () => {
    const ordinary = answer(
      "補足（2つ目の第1条）。式に直すたびに読み方が分かれました。どの読み方が合っていますか？",
    );
    assert.equal(isSplitAnswer(ordinary), false);
    assert.deepEqual(
      sectionAnswers(SECTIONS, [ordinary]),
      answersForSections(SECTIONS, [ordinary]),
    );
    assert.deepEqual(unplacedAnswers(SECTIONS, [ordinary]), []);
  });

  it("counts as a comparison only with its one number in the question and the notes", () => {
    const where = { note: "（2つ目の第1条）", grouped: false };
    assert.equal(isSplitAnswer(answer(splitQuestionText("第1条", where))), true);
    assert.equal(isSplitAnswer(answer(splitQuestionText("第1条", where), ["第2条"])), false);
    assert.equal(
      isSplitAnswer(answer(splitQuestionText("第1条", where), ["第1条", "第2条"])),
      false,
    );
    const otherNote = { note: "（2つ目の第2条）", grouped: false };
    assert.equal(isSplitAnswer(answer(splitQuestionText("第1条", otherNote))), false);
  });

  it("routes nothing when there is nothing", () => {
    assert.deepEqual(sectionAnswers([], []), []);
    assert.equal(isSplitAnswer({ questionId: "", articles: [], question: "", answer: "" }), false);
    assert.deepEqual(route([]), [0, 0, 0]);
  });
});
