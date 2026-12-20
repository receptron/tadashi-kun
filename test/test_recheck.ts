import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver, type Carried } from "../src/core/carryOver.js";
import { lineMarks } from "../src/core/lineMarks.js";
import type { Prompt } from "../src/core/prompts.js";
import { SECTION_CHARS } from "../src/core/sections.js";
import type { Formalization } from "../src/core/schema.js";
import { emptyState, type QuestionList, type State } from "../src/core/state.js";
import { NEEDS_MODEL_FOR_CHANGE, recheckStep } from "../src/node/pipeline.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { deps, fakeGenerate, fakeIo, questionFor } from "./pipelineFakes.js";

const BEFORE = "第1条 社員は出張の前に申請する。\n第2条 日帰りの出張には日当を支払わない。";
const AFTER = "第1条 社員は出張の後に届け出る。\n第2条 日帰りの出張には日当を支払わない。";

const savedFormalization: Formalization = {
  entity: "出張",
  predicates: [
    { id: "Apply", label: "申請する" },
    { id: "DayTrip", label: "日帰りである" },
    { id: "Allowance", label: "日当を支払う" },
  ],
  rules: [
    {
      id: "rule1",
      article: "第1条",
      source: "社員は出張の前に申請する。",
      when: [],
      then: { kind: "all", literals: [lit("Apply")] },
    },
    {
      id: "rule2",
      article: "第2条",
      source: "日帰りの出張には日当を支払わない。",
      when: [lit("DayTrip")],
      then: { kind: "all", literals: [lit("Allowance", true)] },
    },
  ],
  assumptions: [],
  limitations: [],
};

const savedState = (): State => ({
  ...emptyState("規程.txt"),
  lines: lineMarks(splitArticles(BEFORE)),
  answers: [{ questionId: "q1", articles: ["第2条"], question: "日帰りとは？", answer: "当日中" }],
  formalization: savedFormalization,
});

const carriedFor = (state: State, text: string): Carried => {
  const result = carryOver(state, splitArticles(text));
  if (!result.ok) throw new Error(result.reason);
  return result.carried;
};

const questions: QuestionList = {
  questions: [
    {
      id: "q1",
      articles: ["第1条"],
      kind: "deadline",
      question: "いつまでに届け出る？",
      options: ["翌日", "一週間以内"],
      reason: "期限がない",
    },
  ],
};

const newReading: Formalization = {
  entity: "出張",
  predicates: [{ id: "Report", label: "届け出る" }],
  rules: [
    {
      id: "rule1b",
      article: "第1条",
      source: "社員は出張の後に届け出る。",
      when: [],
      then: { kind: "all", literals: [lit("Report")] },
    },
  ],
  assumptions: [],
  limitations: [],
};

const recheckAfterEdit = async (asked = questions, readings = [newReading]) => {
  const prompts: Prompt[] = [];
  const saves: State[] = [];
  const state = savedState();
  const result = await recheckStep(
    AFTER,
    state,
    carriedFor(state, AFTER),
    deps({
      io: fakeIo(),
      generate: fakeGenerate({ questions: asked, formalizations: readings }, prompts),
      save: async (saved) => {
        saves.push(saved);
      },
    }),
  );
  return { prompts, saves, result };
};

describe("recheckStep", () => {
  it("sends only the changed lines and keeps the rest of the saved work", async () => {
    const { prompts, saves, result } = await recheckAfterEdit();
    assert.equal(prompts.length, 2);
    prompts.forEach((prompt) => {
      assert.match(prompt.user, /## 変わった条文/);
      assert.match(prompt.user, /出張の後に届け出る/);
      assert.doesNotMatch(prompt.user, /日帰りの出張には日当を支払わない/);
    });
    assert.match(prompts[1]?.user ?? "", /DayTrip: 日帰りである/);
    assert.match(prompts[1]?.user ?? "", /\[第1条\] いつまでに届け出る？ → 一週間以内/);
    assert.deepEqual(
      result.formalization?.rules.map((rule) => rule.id),
      ["rule2", "rule1b"],
    );
    assert.deepEqual(
      result.answers.map((answer) => [answer.questionId, answer.articles]),
      [
        ["q1", ["第2条"]],
        ["q2", ["第1条"]],
      ],
    );
    assert.deepEqual(result.lines, lineMarks(splitArticles(AFTER)));
    assert.deepEqual(saves, [], "nothing is saved partway");
  });

  it("needs no model when only a line was removed", async () => {
    const shorter = "第2条 日帰りの出張には日当を支払わない。";
    const state = savedState();
    const result = await recheckStep(shorter, state, carriedFor(state, shorter), deps({}));
    assert.deepEqual(
      result.formalization?.rules.map((rule) => rule.id),
      ["rule2"],
    );
  });

  it("refuses without a model when a line must be read again", async () => {
    const state = savedState();
    await assert.rejects(
      recheckStep(AFTER, state, carriedFor(state, AFTER), deps({})),
      new Error(NEEDS_MODEL_FOR_CHANGE),
    );
  });

  it("leaves no half-made progress in the result", async () => {
    const state = { ...savedState(), formalizing: undefined, progress: undefined };
    const result = await recheckStep(
      AFTER,
      state,
      carriedFor(state, AFTER),
      deps({ generate: fakeGenerate({ questions, formalizations: [newReading] }) }),
    );
    assert.equal("progress" in result, false);
    assert.equal("formalizing" in result, false);
  });
});

describe("recheckStep: labels on new answers", () => {
  it("keeps a new answer on the changed lines when the model names a kept one", async () => {
    const misnumbered = {
      ...questions,
      questions: questions.questions.map((question) => ({ ...question, articles: ["第2条"] })),
    };
    const { result } = await recheckAfterEdit(misnumbered);
    const fresh = result.answers.filter((answer) => answer.question.includes("いつまでに"));
    assert.deepEqual(
      fresh.map((answer) => answer.articles),
      [["第1条"]],
    );
  });

  it("asks again when a new rule names a line outside the changed ones", async () => {
    const misplaced = {
      ...newReading,
      rules: newReading.rules.map((reading) => ({ ...reading, article: "第2条" })),
    };
    const { prompts, result } = await recheckAfterEdit(questions, [misplaced, newReading]);
    assert.match(prompts[2]?.user ?? "", /規則「rule1b」の条文「第2条」は、この区切りにありません/);
    assert.deepEqual(
      result.formalization?.rules
        .filter((kept) => kept.id === "rule1b")
        .map((kept) => kept.article),
      ["第1条"],
    );
  });
});

describe("recheckStep: labels on new answers across sections", () => {
  it("keeps each section's new answer on that section's lines", async () => {
    const before = [1, 2, 3]
      .map((n) => `第${n}条 ${"あ".repeat(SECTION_CHARS - 20)}${n}。`)
      .join("\n");
    const after = before.replace("第1条 あ", "第1条 い").replace("第2条 あ", "第2条 い");
    const third = splitArticles(before)[2];
    const kept = {
      ...rule("rule3", [], "all", [lit("P")]),
      article: "第3条",
      source: third?.text ?? "",
    };
    const reading = formalizationOf(["P"], [kept]);
    const fresh = formalizationOf(["P"], []);
    const state: State = {
      ...emptyState("規程.txt"),
      lines: lineMarks(splitArticles(before)),
      formalization: reading,
    };
    const generate = fakeGenerate({
      questionLists: [questionFor("第2条"), questionFor("第2条")],
      formalizations: [fresh, fresh],
    });
    const result = await recheckStep(
      after,
      state,
      carriedFor(state, after),
      deps({ io: fakeIo(), generate }),
    );
    assert.deepEqual(
      result.answers.map((answer) => answer.articles),
      [["第1条"], ["第2条"]],
    );
  });
});
