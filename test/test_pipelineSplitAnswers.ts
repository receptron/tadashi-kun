import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import { splitArticles } from "../src/core/articles.js";
import type { Prompt } from "../src/core/prompts.js";
import { splitQuestionText } from "../src/core/splitPlaces.js";
import type { Formalization } from "../src/core/schema.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { emptyState, type Answer, type State } from "../src/core/state.js";
import type { GenerateJson } from "../src/node/llm.js";
import { extractPermissions } from "../src/node/permissionsExtract.js";
import { formalizeStep } from "../src/node/pipeline.js";
import { createReadings } from "../src/node/readingsStep.js";
import { SECTION_CHARS } from "../src/core/sections.js";
import { lit } from "./helpers.js";
import { deps, fakeGenerate, fakeIo, longText } from "./pipelineFakes.js";

// Every section's line is numbered 第1条, so only the occurrence tells them apart.
const SAME_NUMBERS = longText.replace(/第[0-9]条/gu, "第1条");

const compared = (nth: number, answer = `読み${nth}`): Answer => ({
  questionId: `q${nth}`,
  articles: ["第1条"],
  question: splitQuestionText("第1条", `（${nth}つ目の第1条）`),
  answer,
});

const readingOf = (n: number): Formalization => ({
  entity: "出張",
  predicates: [{ id: `P${n}`, label: `性質${n}` }],
  rules: [
    {
      id: `rule${n}`,
      article: "第1条",
      source: "s",
      when: [],
      then: { kind: "all", literals: [lit(`P${n}`)] },
    },
  ],
  assumptions: [],
  limitations: [],
});

const carries = (prompts: readonly Prompt[], answer: string): boolean[] =>
  prompts.map((prompt) => prompt.user.includes(answer));

describe("a saved comparison answer about one of several same-numbered lines", () => {
  it("reaches only its own section in a plain run", async () => {
    const prompts: Prompt[] = [];
    const state = { ...emptyState("x"), answers: [compared(1)] };
    const generate = fakeGenerate({ formalizations: [1, 2, 3].map(readingOf) }, prompts);
    await formalizeStep(SAME_NUMBERS, state, deps({ generate }));
    assert.deepEqual(carries(prompts, "読み1"), [true, false, false]);
  });

  it("reaches only its own section when continuing", async () => {
    const prompts: Prompt[] = [];
    const state: State = {
      ...emptyState("x"),
      answers: [compared(1), compared(2)],
      sourceDigest: sourceDigest(SAME_NUMBERS),
      formalizing: { formalization: readingOf(1), sectionsDone: 1, sectionCount: 3 },
    };
    const generate = fakeGenerate({ formalizations: [2, 3].map(readingOf) }, prompts);
    await formalizeStep(SAME_NUMBERS, state, deps({ generate }));
    assert.deepEqual(carries(prompts, "読み2"), [true, false]);
    assert.deepEqual(carries(prompts, "読み1"), [false, false]);
  });

  it("is sent only with its own section's permissions", async () => {
    const prompts: Prompt[] = [];
    const generate = (async <Schema extends z.ZodType>(
      schema: Schema,
      prompt: Prompt,
    ): Promise<z.infer<Schema>> => {
      prompts.push(prompt);
      return schema.parse({ predicates: [], quantities: [], permissions: [], unrepresented: [] });
    }) satisfies GenerateJson;
    const formalization = readingOf(1);
    await extractPermissions(
      formalization,
      { articles: splitArticles(SAME_NUMBERS), answers: [compared(1)] },
      { generate, permissionsGate: { kind: "none" } },
      fakeIo(),
    );
    assert.deepEqual(carries(prompts, "読み1"), [true, false, false]);
  });

  it("leaves an ordinary answer about the number in every section that has it", async () => {
    const prompts: Prompt[] = [];
    const ordinary: Answer = { ...compared(1), question: "第1条の申請とは？", answer: "ふつう" };
    const state = { ...emptyState("x"), answers: [ordinary] };
    const generate = fakeGenerate({ formalizations: [1, 2, 3].map(readingOf) }, prompts);
    await formalizeStep(SAME_NUMBERS, state, deps({ generate }));
    assert.deepEqual(carries(prompts, "ふつう"), [true, true, true]);
  });
});

describe("a comparison answer sent with a section", () => {
  // The same saved note names a different line of the second section in each layout.
  const layout = (heading: string) =>
    `${heading} ${"あ".repeat(SECTION_CHARS)}。\n第1条 甲とする。\n第1条 乙とする。`;
  const neutral = { ...compared(2, "その読みで合っています") };

  it("says which of the section's lines it is, so the two layouts send different requests", async () => {
    const second = async (heading: string): Promise<string> => {
      const prompts: Prompt[] = [];
      const generate = fakeGenerate({ formalizations: [readingOf(1), readingOf(2)] }, prompts);
      const state = { ...emptyState("x"), answers: [neutral] };
      await formalizeStep(layout(heading), state, deps({ generate }));
      assert.equal(prompts.length, 2);
      return prompts[1]?.user ?? "";
    };
    const sameNumber = await second("第1条");
    const otherNumber = await second("第2条");
    assert.notEqual(sameNumber, otherNumber);
    assert.match(sameNumber, /（2つ目の第1条、この区切りの条文の1行目）/u);
    assert.match(otherNumber, /（2つ目の第1条、この区切りの条文の2行目）/u);
  });

  it("says the same in the permissions payload", async () => {
    const payload = async (heading: string): Promise<string> => {
      const prompts: Prompt[] = [];
      const generate = (async <Schema extends z.ZodType>(
        schema: Schema,
        prompt: Prompt,
      ): Promise<z.infer<Schema>> => {
        prompts.push(prompt);
        return schema.parse({ predicates: [], quantities: [], permissions: [], unrepresented: [] });
      }) satisfies GenerateJson;
      await extractPermissions(
        readingOf(1),
        { articles: splitArticles(layout(heading)), answers: [neutral] },
        { generate, permissionsGate: { kind: "none" } },
        fakeIo(),
      );
      return prompts.at(-1)?.user ?? "";
    };
    const sameNumber = await payload("第1条");
    const otherNumber = await payload("第2条");
    assert.notEqual(sameNumber, otherNumber);
    assert.match(sameNumber, /この区切りの条文の1行目/u);
    assert.match(otherNumber, /この区切りの条文の2行目/u);
  });

  it("is not sent anywhere when its note names no line, and that is said", async () => {
    const prompts: Prompt[] = [];
    const io = fakeIo();
    const generate = fakeGenerate({ formalizations: [1, 2, 3].map(readingOf) }, prompts);
    const state = { ...emptyState("x"), answers: [compared(4)] };
    await formalizeStep(SAME_NUMBERS, state, deps({ io, generate }));
    assert.deepEqual(carries(prompts, "読み4"), [false, false, false]);
    assert.ok(io.lines.some((line) => line.includes("指している行が今の文章にない")));
  });
});

const TEXT = "第1条 甲とする。\n第1条 乙とする。";
const withSource = (source: string, negated: boolean): Formalization => ({
  ...readingOf(1),
  rules: [
    {
      id: "rule1",
      article: "第1条",
      source,
      when: [],
      then: { kind: "all", literals: [lit("P1", negated)] },
    },
  ],
});
const run = async (state: State, first: Formalization, other: Formalization) => {
  const io = fakeIo();
  const pickFirst = { ...io, choose: async (__q: string, options: string[]) => options[0] ?? "" };
  const readings = createReadings({ io: pickFirst, count: 2, yes: false });
  const generate = fakeGenerate({ formalizations: [first, other] });
  return formalizeStep(TEXT, state, deps({ io: pickFirst, generate, readings }));
};
const scopes = (answers: readonly Answer[]): string[] =>
  answers.map((answer) => /^第1条((?:（[0-9]つ目の第1条）)+)/u.exec(answer.question)?.[1] ?? "");

describe("--readings on two lines of one number", () => {
  it("asks about each line the placed readings split on, leaving out one that cannot place them", async () => {
    const both = (
      source: (line: string) => string,
      first: string,
      second: string,
    ): Formalization => ({
      ...readingOf(1),
      predicates: [
        { id: "P", label: "甲である" },
        { id: "Q", label: "乙である" },
      ],
      rules: [
        {
          id: "r1",
          article: "第1条",
          source: source("甲とする。"),
          when: [],
          then: { kind: "all", literals: [lit(first)] },
        },
        {
          id: "r2",
          article: "第1条",
          source: source("乙とする。"),
          when: [],
          then: { kind: "all", literals: [lit(second)] },
        },
      ],
    });
    const exact = (line: string) => line;
    const unknown = () => "?";
    const io = fakeIo();
    const pickFirst = { ...io, choose: async (__q: string, options: string[]) => options[0] ?? "" };
    const readings = createReadings({ io: pickFirst, count: 3, yes: false });
    const generate = fakeGenerate({
      formalizations: [both(exact, "P", "Q"), both(exact, "Q", "P"), both(unknown, "P", "Q")],
    });
    const after = await formalizeStep(
      TEXT,
      emptyState("x"),
      deps({ io: pickFirst, generate, readings }),
    );
    assert.deepEqual(scopes(after.answers), ["（1つ目の第1条）", "（2つ目の第1条）"]);
    assert.ok(
      io.lines.some((line) => line.includes("決められなかった 1 回の読みを外して比べました")),
    );
    assert.ok(!io.lines.some((line) => line.includes("分かれた条文はありませんでした")));
  });

  it("does not say nothing split when a reading was left out", async () => {
    const io = fakeIo();
    const readings = createReadings({ io, count: 2, yes: false });
    const generate = fakeGenerate({
      formalizations: [withSource("甲とする。", false), withSource("?", false)],
    });
    await formalizeStep(TEXT, emptyState("x"), deps({ io, generate, readings }));
    assert.ok(!io.lines.some((line) => line.includes("分かれた条文はありませんでした")));
    assert.ok(io.lines.some((line) => line.includes("比べられなかった読みがある")));
    assert.ok(io.lines.some((line) => line.includes("比べていません")));
  });
});

describe("--readings on two lines of one number, run again", () => {
  it("keeps an answer about another line", async () => {
    const other = compared(1, "前の読み");
    const otherText: Answer = {
      ...other,
      question: other.question.replace("1つ目", "3つ目"),
    };
    const after = await run(
      { ...emptyState("x"), answers: [otherText] },
      withSource("乙とする。", false),
      withSource("乙とする。", true),
    );
    assert.deepEqual(scopes(after.answers), ["（3つ目の第1条）", "（2つ目の第1条）"]);
  });
});
