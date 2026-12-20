import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { anchoredToAsked } from "../src/core/freshAnswers.js";
import type { Answer } from "../src/core/state.js";

const answer = (articles: string[]): Answer => ({
  questionId: "q1",
  articles,
  question: "速やかにとは？",
  answer: "三日以内",
});

describe("anchoredToAsked", () => {
  const asked = ["2行目", "3行目"];

  it("keeps an answer about lines that were asked about", () => {
    assert.deepEqual(anchoredToAsked([answer(["3行目"])], asked), [answer(["3行目"])]);
  });

  it("keeps an answer about the whole text", () => {
    assert.deepEqual(anchoredToAsked([answer([])], asked), [answer([])]);
  });

  it("moves an answer naming a line that was not asked about onto every asked line", () => {
    assert.deepEqual(anchoredToAsked([answer(["1行目"])], asked), [answer(asked)]);
    assert.deepEqual(anchoredToAsked([answer(["1行目", "2行目"])], asked), [answer(asked)]);
  });

  it("returns nothing for no answers", () => {
    assert.deepEqual(anchoredToAsked([], asked), []);
  });
});
