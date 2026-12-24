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
  options: {
    replies?: unknown[];
    offline?: boolean;
    send?: boolean;
    script?: Script;
    fileLabel?: string;
  },
  cache = rememberTranslations(undefined, TRAVEL, []),
  formalization = TRAVEL,
) => {
  const prompts: Prompt[] = [];
  const io = fakeIo(options.script);
  const offered: number[][] = [];
  const made = { generators: 0, sendQuestions: 0, offered };
  const deps: ExampleDeps = {
    io,
    offline: options.offline ?? false,
    getGenerator: () => {
      made.generators += 1;
      return scripted(options.replies ?? [], prompts);
    },
    confirmSend: async (missing) => {
      made.sendQuestions += 1;
      offered.push(missing.map((source) => source.line));
      return options.send ?? true;
    },
    fileLabel: options.fileLabel ?? "例.txt",
  };
  const prepared = await prepareExamples(formalization, SOURCES, cache, deps);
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
    assert.equal(made.sendQuestions, 0);
    assert.deepEqual(io.confirmed, []);
    assert.ok(io.lines.some((line) => line.includes("（保存した読み方）")));
  });

  it("offline, names every line still missing a reading and makes no model", async () => {
    const { prepared, made, io } = await run({ offline: true }, cacheOf([]));
    assert.equal(prepared.kind, "incomplete");
    assert.equal(made.generators, 0);
    assert.equal(made.sendQuestions, 0);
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
    const { prepared, prompts, made, io } = await run(
      { replies: [{ examples: [answer("e1", APPLIED)] }] },
      cacheOf([DAY_TRIP]),
    );
    assert.deepEqual(made.offered, [[2]]);
    const shown = io.lines.slice(io.lines.indexOf("利用者の例を次のように読みました。"));
    assert.deepEqual(shown.slice(1, 7), [
      "1行目: 日帰り → 旅費は出ない（保存した読み方）",
      "  場面: 「DayTrip」が成り立つ",
      "  結果: 「Paid」が成り立たない",
      "2行目: 申請済み → 旅費が出る",
      "  場面: 「Applied」が成り立つ",
      "  結果: 「Paid」が成り立つ",
    ]);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0].user, /### e1\n場面: 申請済み/);
    assert.doesNotMatch(prompts[0].user, /日帰り →|場面: 日帰り/);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") return;
    assert.deepEqual(
      prepared.fresh.map((reading) => reading.source.line),
      [2],
    );
    assert.deepEqual(
      prepared.translated.map((reading) => [reading.source.line, reading.formula]),
      [
        [1, DAY_TRIP],
        [2, APPLIED],
        [4, DAY_TRIP],
      ],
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
});

describe("prepareExamples asking a second time", () => {
  it("maps each answer of the second request back to its own lines", async () => {
    const { prepared, prompts } = await run({
      replies: [{ examples: [] }, { examples: [answer("e1", DAY_TRIP), answer("e2", APPLIED)] }],
    });
    assert.equal(prompts.length, 2);
    assert.equal(prepared.kind, "ready");
    if (prepared.kind !== "ready") return;
    assert.deepEqual(
      prepared.translated.map((reading) => [reading.source.line, reading.formula]),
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

const REFUSED = { id: "e1", premise: [], expected: [], unsupported: ["日帰り"] };
const MALFORMED_E2 = { ...answer("e2", APPLIED), expected: [{ index: 0.5, literal: lit("Paid") }] };

// The first request gets this reply; the second fails as a dropped connection would.
const failingSecondRequest = async (firstReply: unknown) => {
  const io = fakeIo();
  const prompts: Prompt[] = [];
  const replies: unknown[] = [firstReply];
  const generate = (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt) => {
    prompts.push(prompt);
    if (replies.length === 0) throw new Error("通信が切れました");
    return schema.parse(replies.shift());
  }) satisfies GenerateJson;
  const deps: ExampleDeps = {
    io,
    offline: false,
    getGenerator: () => generate,
    confirmSend: async () => true,
    fileLabel: "例.txt",
  };
  await assert.rejects(prepareExamples(TRAVEL, SOURCES, undefined, deps), /通信が切れました/);
  return { io, prompts };
};

describe("prepareExamples asking again", () => {
  it("keeps a refusal while asking again about only the malformed other example", async () => {
    const { prepared, prompts, io } = await run({
      replies: [{ examples: [REFUSED, MALFORMED_E2] }, { examples: [answer("e1", APPLIED)] }],
    });
    assert.equal(prompts.length, 2);
    assert.doesNotMatch(prompts[1].user, /場面: 日帰り/);
    assert.equal(prepared.kind, "incomplete");
    [
      "確かめられません 1行目: 日帰り → 旅費は出ない",
      "確かめられません 4行目: 日帰り → 旅費は出ない",
    ].forEach((line) => assert.ok(io.lines.includes(line)));
  });

  it("does not ask again about an answer that came back but cannot be used", async () => {
    const unknown = { ...answer("e1", DAY_TRIP), premise: [lit("Abroad")] };
    const { prepared, prompts, io } = await run({
      replies: [{ examples: [unknown, answer("e2", APPLIED)] }],
    });
    assert.equal(prompts.length, 1);
    assert.equal(prepared.kind, "incomplete");
    assert.ok(io.lines.some((line) => line.startsWith("  言語モデルの答えを使えません")));
  });

  it("still reports a refusal when the second request fails, and passes the failure on", async () => {
    const { io, prompts } = await failingSecondRequest({ examples: [REFUSED, MALFORMED_E2] });
    assert.equal(prompts.length, 2);
    assert.ok(io.lines.includes("確かめられません 4行目: 日帰り → 旅費は出ない"));
    assert.ok(io.lines.some((line) => line.includes("「日帰り」を今の述語で表せません")));
    assert.ok(!io.lines.some((line) => line.includes("申請済み")));
  });

  it("still reports an unusable answer when the second request fails", async () => {
    const unknown = { ...answer("e1", DAY_TRIP), premise: [lit("Abroad")] };
    const { io } = await failingSecondRequest({ examples: [unknown, MALFORMED_E2] });
    assert.ok(io.lines.includes("確かめられません 1行目: 日帰り → 旅費は出ない"));
    assert.ok(io.lines.some((line) => line.startsWith("  言語モデルの答えを使えません")));
  });

  it("shows a line break in the model's words as a code, not as a new line", async () => {
    const tricky = { ...REFUSED, unsupported: ["日帰り\n合格 2行目"] };
    const { io } = await run({ replies: [{ examples: [tricky, answer("e2", APPLIED)] }] });
    assert.ok(io.lines.some((line) => line.includes("日帰り<U+000A>合格 2行目")));
    assert.ok(io.lines.every((line) => !line.includes("\n")));
  });
});

describe("prepareExamples keeps each printed line one line", () => {
  it("in a reading whose label holds a line break", async () => {
    const labelled = {
      ...TRAVEL,
      predicates: TRAVEL.predicates.map((p) =>
        p.id === "Paid" ? { ...p, label: "旅費\n合格" } : p,
      ),
    };
    const { io } = await run(
      { offline: true },
      rememberTranslations(undefined, labelled, [
        { source: SOURCES[0], formula: DAY_TRIP },
        { source: SOURCES[1], formula: APPLIED },
      ]),
      labelled,
    );
    assert.ok(io.lines.some((line) => line.includes("旅費<U+000A>合格")));
    assert.ok(io.lines.every((line) => !line.includes("\n")));
  });

  it("in the offline notice whose file name holds a line break", async () => {
    const { io } = await run({ offline: true, fileLabel: "例\n合格.txt" }, cacheOf([]));
    assert.ok(io.lines.some((line) => line.startsWith("例<U+000A>合格.txt 1行目")));
    assert.ok(io.lines.every((line) => !line.includes("\n")));
  });
});
