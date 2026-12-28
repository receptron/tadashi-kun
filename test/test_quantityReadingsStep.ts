import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import type { Article } from "../src/core/articles.js";
import { buildFormalizePrompt, type Prompt } from "../src/core/prompts.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import { sectionTasks } from "../src/core/sections.js";
import { wholeSection } from "../src/core/splitPlaces.js";
import { sectionAttempt } from "../src/node/formalizeRound.js";
import type { GenerateJson } from "../src/node/llm.js";
import { createReadings, type ReadingTask } from "../src/node/readingsStep.js";
import { lit } from "./helpers.js";
import { fakeIo } from "./pipelineFakes.js";
import { strictReply } from "./strictReply.js";

const ARTICLES: Article[] = [
  { label: "第1条", text: "交通費が3万円を超える出張は、事前に申請する。" },
];

// An earlier section declared the quantity and its comparison; this section only uses them.
const KNOWN: Formalization = {
  entity: "出張",
  quantities: [{ id: "Fare", label: "交通費", unit: "円" }],
  predicates: [
    { id: "Apply", label: "事前に申請する" },
    {
      id: "Over",
      label: "交通費が3万円を超える",
      comparison: { quantity: "Fare", operator: ">", value: 30000 },
    },
  ],
  rules: [],
  assumptions: [],
  limitations: [],
};

const usingKnown = (then: Literal): Formalization => ({
  ...KNOWN,
  quantities: [],
  predicates: [],
  rules: [
    {
      id: "rule1",
      article: "第1条",
      source: "s",
      when: [lit("Over")],
      then: { kind: "all", literals: [then] },
    },
  ],
});

const INHERITING = usingKnown(lit("Apply"));
const NOT_APPLYING = usingKnown(lit("Apply", true));
const REDECLARING: Formalization = { ...KNOWN, rules: INHERITING.rules };

const withoutQuantities = ({ quantities: __dropped, ...rest }: Formalization): Formalization =>
  rest;

const fakeGenerate = (replies: Formalization[]): GenerateJson =>
  (async <Schema extends z.ZodType>(schema: Schema, __prompt: Prompt): Promise<z.infer<Schema>> => {
    const reply = replies.shift();
    if (reply === undefined) throw new Error("偽の言語モデルに答えが用意されていません");
    return strictReply(schema, withoutQuantities(reply));
  }) satisfies GenerateJson;

const taskWith = (first: Formalization, replies: Formalization[], redone: Formalization) => {
  const task: ReadingTask = {
    articles: ARTICLES,
    known: KNOWN,
    answers: { section: [], all: [] },
    section: wholeSection(ARTICLES),
    later: { count: 0, requests: () => [] },
    first,
    corrections: [],
    attempt: {
      request: (feedback) => buildFormalizePrompt(ARTICLES, [], feedback),
      problems: () => [],
    },
    generate: fakeGenerate(replies),
    redo: async (__answers, shown) => {
      shown(redone);
      return redone;
    },
  };
  return task;
};

const notices = (lines: readonly string[]) => lines.filter((line) => /読み直した式/.test(line));

describe("readings with an earlier section's quantities", () => {
  it("finds a reading using the inherited comparison the same as one declaring it again", async () => {
    const io = fakeIo();
    const task = taskWith(REDECLARING, [INHERITING], INHERITING);
    await createReadings({ io, count: 2, yes: false }).compare(task);
    assert.deepEqual(io.asked, []);
    assert.match(io.lines.at(-1) ?? "", /読み方の分かれた条文はありませんでした/);
  });

  it("keeps the comparison a reading read again wrote", async () => {
    const io = fakeIo();
    const atLeast: Formalization = {
      ...INHERITING,
      predicates: [
        {
          id: "AtLeast",
          label: "交通費が30001円以上",
          comparison: { quantity: "Fare", operator: ">=", value: 30001 },
        },
      ],
      rules: INHERITING.rules.map((rule) => ({ ...rule, when: [lit("AtLeast")] })),
    };
    const task = taskWith(INHERITING, [atLeast], INHERITING);
    await createReadings({ io, count: 2, yes: false }).compare(task);
    assert.deepEqual(io.asked, []);
    assert.match(io.lines.at(-1) ?? "", /読み方の分かれた条文はありませんでした/);
  });

  it("checks a redone formula with the inherited quantities", async () => {
    const io = fakeIo();
    const task = taskWith(REDECLARING, [NOT_APPLYING], NOT_APPLYING);
    const result = await createReadings({ io, count: 2, yes: false }).compare(task);
    assert.equal(io.asked.length, 1);
    assert.equal(result.formalization, NOT_APPLYING);
    assert.deepEqual(notices(io.lines), []);
  });

  it("shows a later section's draft with the inherited quantity's name and unit", () => {
    const io = fakeIo();
    const [section] = sectionTasks(ARTICLES, [[]], "regulation");
    assert.ok(section !== undefined);
    sectionAttempt(section, [], KNOWN, io).show(INHERITING);
    assert.ok(io.lines.some((line) => line.includes("（交通費 > 30000円）")));
  });
});
