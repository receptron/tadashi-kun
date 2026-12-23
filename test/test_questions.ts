import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Candidate } from "../src/core/detect.js";
import { candidatesToQuestions } from "../src/core/questions.js";

const candidate = (articles: string[], question: string, reason: string): Candidate => ({
  articles,
  kind: "open_list",
  excerpt: "",
  question,
  options: [reason],
  reason,
});

describe("candidatesToQuestions", () => {
  it("keeps the first of each article and question, in order, numbered without gaps", () => {
    const questions = candidatesToQuestions([
      candidate(["第1条"], "同じ質問", "一つ目"),
      candidate(["第2条"], "別の質問", "二つ目"),
      candidate(["第1条"], "同じ質問", "重なり"),
      candidate(["第3条"], "同じ質問", "別の条文"),
    ]);
    assert.deepEqual(
      questions.map(({ id, articles, reason }) => [id, articles.join(","), reason]),
      [
        ["q1", "第1条", "一つ目"],
        ["q2", "第2条", "二つ目"],
        ["q3", "第3条", "別の条文"],
      ],
    );
  });
});
