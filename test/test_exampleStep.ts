import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import { rememberTranslations } from "../src/core/exampleCache.js";
import { parseExamples } from "../src/core/examples.js";
import type { Prompt } from "../src/core/prompts.js";
import { prepareExamples, type ExampleDeps } from "../src/node/exampleStep.js";
import type { GenerateJson } from "../src/node/llm.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { fakeIo, type Script } from "./pipelineFakes.js";

const TRAVEL = formalizationOf(
  ["DayTrip", "Applied", "Paid"],
  [rule("r1", [lit("DayTrip"), lit("Applied", true)], "all", [lit("Paid", true)])],
);
const SOURCES = parseExamples(
  ["日帰り → 旅費は出ない", "申請済み → 旅費が出る", "", "日帰り → 旅費は出ない"].join("\n"),
).examples;
const DAY_TRIP = { premise: [lit("DayTrip")], expected: [lit("Paid", true)] };
const APPLIED = { premise: [lit("Applied")], expected: [lit("Paid")] };

const answer = (id: string, formula: typeof DAY_TRIP) => ({
  id,
  premise: formula.premise,
  expected: formula.expected.map((literal, index) => ({ index, literal })),
  unsupported: [],
});

// Each request takes the next raw reply and parses it with the schema it was given, as the backends do.
const scripted = (replies: unknown[], prompts: Prompt[]): GenerateJson =>
  (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt): Promise<z.infer<Schema>> => {
    prompts.push(prompt);
    return schema.parse(replies.shift());
  }) satisfies GenerateJson;

const run = async (
  options: { replies?: unknown[]; offline?: boolean; send?: boolean; script?: Script },
  cache = rememberTranslations(undefined, TRAVEL, []),
) => {
  const prompts: Prompt[] = [];
  const io = fakeIo(options.script);
  const made = { generators: 0 };
  const deps: ExampleDeps = {
    io,
    offline: options.offline ?? false,
    getGenerator: () => {
      made.generators += 1;
      return scripted(options.replies ?? [], prompts);
    },
    confirmSend: async () => options.send ?? true,
    fileLabel: "例.txt",
  };
  const prepared = await prepareExamples(TRAVEL, SOURCES, cache, deps);
  return { prepared, prompts, io, made };
};

const cacheOf = (formulas: (typeof DAY_TRIP)[]) =>
  rememberTranslations(
    undefined,
    TRAVEL,
    formulas.map((formula, index) => ({ source: SOURCES[index], formula })),
  );

describe("prepareExamples with saved readings", () => {
  it("uses them without making a model, asking to send, or asking to confirm", async () => {
    const { prepared, made, io } = await run({ offline: true }, cacheOf([DAY_TRIP, APPLIED]));
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") return;
    assert.deepEqual(
      prepared.translated.map((reading) => reading.source.line),
      [1, 2, 4],
    );
    assert.deepEqual(prepared.fresh, []);
    assert.equal(made.generators, 0);
    assert.deepEqual(io.confirmed, []);
    assert.ok(io.lines.some((line) => line.includes("（保存した読み方）")));
  });

  it("offline, names every line still missing a reading and makes no model", async () => {
    const { prepared, made, io } = await run({ offline: true }, cacheOf([]));
    assert.equal(prepared.kind, "incomplete");
    assert.equal(made.generators, 0);
    [1, 2, 4].forEach((line) =>
      assert.ok(
        io.lines.includes(`例.txt ${line}行目: 今の述語で使える例の読み方が保存されていません`),
      ),
    );
    assert.ok(io.lines.includes("--no-llm を外して check を実行してください"));
  });
});

describe("prepareExamples asking the model", () => {
  it("sends only the distinct texts that are missing, once", async () => {
    const { prepared, prompts } = await run(
      { replies: [{ examples: [answer("e1", APPLIED)] }] },
      cacheOf([DAY_TRIP]),
    );
    assert.equal(prompts.length, 1);
    assert.match(prompts[0].user, /### e1\n場面: 申請済み/);
    assert.doesNotMatch(prompts[0].user, /日帰り →|場面: 日帰り/);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") return;
    assert.deepEqual(
      prepared.fresh.map((reading) => reading.source.line),
      [2],
    );
  });

  it("asks once more about only the examples left unanswered", async () => {
    const { prepared, prompts } = await run({
      replies: [{ examples: [answer("e1", DAY_TRIP)] }, { examples: [answer("e1", APPLIED)] }],
    });
    assert.equal(prompts.length, 2);
    assert.doesNotMatch(prompts[1].user, /場面: 日帰り/);
    assert.match(prompts[1].user, /### e1\n場面: 申請済み/);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") return;
    assert.deepEqual(
      prepared.fresh.map((reading) => [reading.source.line, reading.formula]),
      [
        [1, DAY_TRIP],
        [2, APPLIED],
        [4, DAY_TRIP],
      ],
    );
  });

  it("stops when the second answer still leaves one out", async () => {
    const { prepared, io } = await run({
      replies: [{ examples: [answer("e1", DAY_TRIP)] }, { examples: [] }],
    });
    assert.equal(prepared.kind, "incomplete");
    assert.ok(io.lines.includes("確かめられません 2行目: 申請済み → 旅費が出る"));
    assert.ok(io.lines.includes("  言語モデルから、この例の答えが返ってきませんでした"));
  });
});

describe("prepareExamples stopping", () => {
  it("does not ask again about an example the model refused beside a malformed answer", async () => {
    const malformed = {
      ...answer("e1", DAY_TRIP),
      expected: [{ index: 0.5, literal: lit("Paid") }],
    };
    const refused = { id: "e1", premise: [], expected: [], unsupported: ["日帰り"] };
    const { prepared, prompts, io } = await run({
      replies: [{ examples: [refused, malformed, answer("e2", APPLIED)] }],
    });
    assert.equal(prompts.length, 1);
    assert.equal(prepared.kind, "incomplete");
    assert.ok(io.lines.includes("確かめられません 4行目: 日帰り → 旅費は出ない"));
    assert.ok(io.lines.some((line) => line.includes("「日帰り」を今の述語で表せません")));
    assert.deepEqual(io.confirmed, []);
  });

  it("sends nothing when sending is declined", async () => {
    const { prepared, made } = await run({ send: false });
    assert.equal(prepared.kind, "incomplete");
    assert.equal(made.generators, 0);
  });

  it("keeps nothing new when the reading is not accepted", async () => {
    const { prepared, io } = await run({
      replies: [{ examples: [answer("e1", DAY_TRIP), answer("e2", APPLIED)] }],
      script: { confirms: [false], inputs: [] },
    });
    assert.equal(prepared.kind, "incomplete");
    assert.deepEqual(io.confirmed, ["この読み方で例を確かめますか？"]);
    assert.ok(io.lines.includes("4行目: 日帰り → 旅費は出ない"));
  });
});
