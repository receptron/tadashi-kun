import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Prompt } from "../src/core/prompts.js";
import { READINGS_RECHECK_LINE, resumedSectionsLine } from "../src/core/readingQuestions.js";
import { splitQuestionText } from "../src/core/splitPlaces.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { emptyState, type Answer, type State } from "../src/core/state.js";
import { formalizeStep, recheckStep } from "../src/node/pipeline.js";
import { createReadings } from "../src/node/readingsStep.js";
import { lit } from "./helpers.js";
import { deps, fakeGenerate, fakeIo, longText, recorder } from "./pipelineFakes.js";

const TEXT = "第1条 出張する場合は、事前に申請する。\n第2条 日帰りの出張は、申請を要しない。";

const SAVED: Answer = { questionId: "q1", articles: ["第1条"], question: "問", answer: "答" };

const whole = (second: Literal): Formalization => ({
  entity: "出張",
  predicates: [
    { id: "Apply", label: "事前に申請する" },
    { id: "DayTrip", label: "日帰りである" },
  ],
  rules: [
    {
      id: "rule2",
      article: "第2条",
      source: "s",
      when: [lit("DayTrip")],
      then: { kind: "all", literals: [second] },
    },
  ],
  assumptions: [],
  limitations: [],
});

const FIRST = whole(lit("Apply", true));
const OTHER = whole(lit("Apply"));

const withAnswers = (answers: Answer[]): State => ({ ...emptyState("x"), answers });

describe("formalizeStep with --readings on a short document", () => {
  it("sends the first request again and keeps the first reading when all agree", async () => {
    const prompts: Prompt[] = [];
    const io = fakeIo();
    const readings = createReadings({ io, count: 3, yes: false });
    const generate = fakeGenerate({ formalizations: [FIRST, FIRST, FIRST] }, prompts);
    const state = await formalizeStep(TEXT, withAnswers([SAVED]), deps({ io, generate, readings }));
    assert.equal(prompts.length, 3);
    assert.equal(prompts[1]?.user, prompts[0]?.user);
    assert.equal(prompts[2]?.user, prompts[0]?.user);
    assert.deepEqual(state.formalization, FIRST);
    assert.deepEqual(state.answers, [SAVED]);
  });

  it("saves the chosen reading and makes the formula again from it", async () => {
    const prompts: Prompt[] = [];
    const io = fakeIo();
    const readings = createReadings({ io, count: 2, yes: false });
    const generate = fakeGenerate({ formalizations: [FIRST, OTHER, OTHER] }, prompts);
    const state = await formalizeStep(TEXT, withAnswers([SAVED]), deps({ io, generate, readings }));
    assert.deepEqual(state.formalization, OTHER);
    assert.deepEqual(
      state.answers.map((answer) => [answer.questionId, answer.question]),
      [
        ["q1", "問"],
        ["q2", splitQuestionText("第2条")],
      ],
    );
    assert.equal(prompts.length, 3);
    assert.match(prompts[2]?.user ?? "", /\[第2条\] 第2条は、式に直すたびに/);
    assert.equal(
      io.confirmed.filter((message) => message === "この読み方で合っていますか？").length,
      2,
    );
  });

  it("passes the reader's correction of the first reading to the others", async () => {
    const prompts: Prompt[] = [];
    const io = fakeIo({ confirms: [false, true, true], inputs: ["第2条は例外"] });
    const readings = createReadings({ io, count: 2, yes: false });
    const generate = fakeGenerate({ formalizations: [OTHER, FIRST, FIRST] }, prompts);
    await formalizeStep(TEXT, withAnswers([]), deps({ io, generate, readings }));
    assert.equal(prompts[2]?.user, prompts[1]?.user);
    assert.match(prompts[2]?.user ?? "", /- 第2条は例外/);
  });
});

const sectionReading = (article: string, negated: boolean): Formalization => ({
  entity: "出張",
  predicates: [{ id: `P${article.slice(1, 2)}`, label: `${article}の性質` }],
  rules: [
    {
      id: `rule${article.slice(1, 2)}`,
      article,
      source: "s",
      when: [],
      then: { kind: "all", literals: [lit(`P${article.slice(1, 2)}`, negated)] },
    },
  ],
  assumptions: [],
  limitations: [],
});

describe("formalizeStep with --readings on a long document", () => {
  it("compares each section and saves its answer with that section", async () => {
    const io = fakeIo();
    const { saved, save } = recorder();
    const readings = createReadings({ io, count: 2, yes: false });
    const formalizations = [
      sectionReading("第1条", false),
      sectionReading("第1条", false),
      sectionReading("第2条", false),
      sectionReading("第2条", true),
      sectionReading("第2条", true),
      sectionReading("第3条", false),
      sectionReading("第3条", false),
    ];
    const generate = fakeGenerate({ formalizations });
    const state = await formalizeStep(
      longText,
      withAnswers([]),
      deps({ io, save, generate, readings }),
    );
    assert.equal(formalizations.length, 0);
    assert.deepEqual(
      saved.map((each) => [each.formalizing?.sectionsDone, each.answers.length]),
      [
        [1, 0],
        [2, 1],
        [3, 1],
      ],
    );
    assert.deepEqual(state.answers[0]?.articles, ["第2条"]);
    assert.equal(state.formalization?.rules[1]?.then.literals[0]?.negated, true);
  });

  it("says which sections made before were not compared", async () => {
    const io = fakeIo();
    const readings = createReadings({ io, count: 2, yes: false });
    const partial: State = {
      ...withAnswers([]),
      sourceDigest: sourceDigest(longText),
      formalizing: {
        formalization: sectionReading("第1条", false),
        sectionsDone: 2,
        sectionCount: 3,
      },
    };
    const generate = fakeGenerate({
      formalizations: [sectionReading("第3条", false), sectionReading("第3条", false)],
    });
    await formalizeStep(longText, partial, deps({ io, generate, readings }));
    assert.ok(io.lines.includes(resumedSectionsLine(2)));
  });
});

describe("recheckStep with --readings", () => {
  it("says the changed lines are not compared", async () => {
    const io = fakeIo();
    const readings = createReadings({ io, count: 2, yes: false });
    const carried = { answers: [], formalization: FIRST, redo: [], removed: [] };
    await recheckStep(TEXT, withAnswers([]), carried, deps({ io, readings }));
    assert.ok(io.lines.includes(READINGS_RECHECK_LINE));
  });
});
