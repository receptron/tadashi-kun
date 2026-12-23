import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { z } from "zod";
import type { Prompt } from "../src/core/prompts.js";
import { SECTION_CHARS } from "../src/core/sections.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { emptyState, type State } from "../src/core/state.js";
import type { GenerateJson } from "../src/node/llm.js";
import { askStep, formalizeStep } from "../src/node/pipeline.js";
import { examplePath, formalizationOf } from "./helpers.js";
import {
  deps,
  fakeGenerate,
  fakeIo,
  longText,
  questionFor,
  recorder,
  sectionGenerate,
} from "./pipelineFakes.js";

const sourceText = readFileSync(examplePath("出張規程.txt"), "utf8");

// The question request main sent for 出張規程.txt (no dictionary tokens); a short document must
// still send exactly this. For an intended prompt change, read the prompt diff, then recompute it
// from the reviewed revision.
const MAIN_REQUEST_SHA256 = "764b11e9efe31de832bce681d2959ebc82ff75c4b5dd17db77f4661b8c052859";

describe("askStep on a long document", () => {
  it("asks about every section, numbering the questions across the document", async () => {
    const prompts: Prompt[] = [];
    const io = fakeIo();
    const { saved, save } = recorder();
    const state = await askStep(
      longText,
      emptyState("x"),
      deps({ io, save, generate: sectionGenerate(prompts) }),
    );
    assert.equal(prompts.length, 3);
    prompts.forEach((prompt, index) =>
      assert.ok(prompt.user.includes(`長い文章を 3 に分けた、${index + 1} 番目の区切りです。`)),
    );
    assert.deepEqual(
      state.answers.map((answer) => [answer.questionId, answer.articles[0]]),
      [
        ["q1", "第1条"],
        ["q2", "第2条"],
        ["q3", "第3条"],
      ],
    );
    assert.ok(io.lines.includes("区切り 2/3 の質問を作っています…"));
    assert.ok(io.lines.some((line) => line.startsWith("（3/3） [第3条]")));
    assert.equal(saved.length, 6);
    assert.equal("progress" in state, false);
  });

  it("sends a short document the same request as before", async () => {
    const prompts: Prompt[] = [];
    const generate = fakeGenerate({ questions: { questions: [] } }, prompts);
    await askStep(sourceText, emptyState("x"), deps({ generate }));
    assert.equal(prompts.length, 1);
    const fingerprint = createHash("sha256").update(JSON.stringify(prompts[0])).digest("hex");
    assert.equal(fingerprint, MAIN_REQUEST_SHA256);
    assert.doesNotMatch(prompts[0]?.user ?? "", /区切り/);
  });

  it("tells the model which section it reads, and to ask only about it", async () => {
    const prompts: Prompt[] = [];
    await askStep(longText, emptyState("x"), deps({ generate: sectionGenerate(prompts) }));
    assert.ok(
      prompts[1]?.user.includes(
        "## 区切り\n長い文章を 3 に分けた、2 番目の区切りです。ほかの区切りは別に調べるので、この区切りの条文についてだけ質問してください。",
      ),
    );
  });
});

describe("askStep requests and ids", () => {
  it("keeps the model's own question ids when the document is one section", async () => {
    const own = { ...questionFor("第3条").questions[0], id: "q7" };
    const generate = fakeGenerate({ questions: { questions: [own] } });
    const state = await askStep(sourceText, emptyState("x"), deps({ generate }));
    assert.deepEqual(
      state.answers.map((answer) => answer.questionId),
      ["q7"],
    );
  });

  it("sends a repeated label's candidates with their own section", async () => {
    const text = `第1条 ${"あ".repeat(SECTION_CHARS)}。\n第1条 速やかに送る。`;
    const prompts: Prompt[] = [];
    await askStep(text, emptyState("x"), deps({ generate: sectionGenerate(prompts) }));
    assert.doesNotMatch(prompts[0]?.user ?? "", /速やかに」/);
    assert.match(prompts[1]?.user ?? "", /（2つ目の第1条）「速やかに」/);
  });

  it("works without a save callback, as library callers used it", async () => {
    const { save: __none, ...withoutSave } = deps({});
    const state = await askStep("速やかに送る。", emptyState("x"), withoutSave);
    assert.equal(state.progress, undefined);
  });
});

// Questions made before the last section (3) differ from sections read (2), so numbering by
// section would collide.
const QUESTIONS_PER_SECTION = [3, 0, 1];
const unevenGenerate = (prompts: Prompt[] = []): GenerateJson =>
  (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt): Promise<z.infer<Schema>> => {
    prompts.push(prompt);
    const index = Number(/、([0-9]+) 番目の区切り/.exec(prompt.user)?.[1] ?? "1") - 1;
    const [question] = questionFor(`第${index + 1}条`).questions;
    const count = QUESTIONS_PER_SECTION[index] ?? 0;
    return schema.parse({ questions: Array.from({ length: count }, () => question) });
  }) satisfies GenerateJson;

describe("askStep numbering when sections give different numbers of questions", () => {
  const ids = (state: State): string[] => state.answers.map((answer) => answer.questionId);

  it("numbers by the questions made so far, not by the section", async () => {
    const state = await askStep(longText, emptyState("x"), deps({ generate: unevenGenerate() }));
    assert.deepEqual(ids(state), ["q1", "q2", "q3", "q4"]);
  });

  it("asks every question of a long document, past the per-request limit", async () => {
    const MANY_PER_SECTION = 4;
    const ANSWERED_BEFORE_STOP = 9;
    const requests: Prompt[] = [];
    const many = (async <Schema extends z.ZodType>(
      schema: Schema,
      prompt: Prompt,
    ): Promise<z.infer<Schema>> => {
      requests.push(prompt);
      const [question] = questionFor("第1条").questions;
      return schema.parse({ questions: Array.from({ length: MANY_PER_SECTION }, () => question) });
    }) satisfies GenerateJson;
    const { saved, save } = recorder();
    const state = await askStep(longText, emptyState("x"), deps({ save, generate: many }));
    assert.equal(ids(state).at(-1), "q12");
    const stopped = saved.find((checkpoint) => checkpoint.answers.length === ANSWERED_BEFORE_STOP);
    assert.ok(stopped);
    requests.length = 0;
    const io = fakeIo();
    const resumed = await askStep(longText, stopped, deps({ io, generate: many }));
    assert.deepEqual(ids(resumed), ids(state));
    assert.equal(io.asked.length, MANY_PER_SECTION * 3 - ANSWERED_BEFORE_STOP);
    assert.equal(requests.length, 0);
  });

  it("keeps numbering right when continuing after a section that gave none", async () => {
    const { saved, save } = recorder();
    await askStep(longText, emptyState("x"), deps({ save, generate: unevenGenerate() }));
    const afterEmpty = saved.find((state) => state.progress?.sectionsRead === 2);
    assert.ok(afterEmpty);
    const io = fakeIo({ confirms: [true], inputs: [] });
    const requests: Prompt[] = [];
    const state = await askStep(
      longText,
      afterEmpty,
      deps({ io, generate: unevenGenerate(requests) }),
    );
    assert.deepEqual(ids(state), ["q1", "q2", "q3", "q4"]);
    assert.equal(requests.length, 1);
    assert.match(requests[0]?.user ?? "", /3 番目の区切り/);
  });
});

describe("askStep continuing in another layout", () => {
  it("does not offer to continue questions asked in another layout", async () => {
    const { saved, save } = recorder();
    await askStep(longText, emptyState("x"), deps({ save, generate: unevenGenerate() }), "<p");
    const afterEmpty = saved.find((state) => state.progress?.sectionsRead === 2);
    assert.ok(afterEmpty);
    const io = fakeIo();
    const generate = unevenGenerate();
    const state = await askStep(longText, afterEmpty, deps({ io, generate }), "<table");
    assert.ok(!io.confirmed.some((message) => message.includes("続きから")));
    assert.equal(state.sourceDigest, sourceDigest(longText, "<table"));
  });

  it("offers to continue questions saved before layouts were kept", async () => {
    const { saved, save } = recorder();
    await askStep(longText, emptyState("x"), deps({ save, generate: unevenGenerate() }));
    const afterEmpty = saved.find((state) => state.progress?.sectionsRead === 2);
    assert.ok(afterEmpty);
    const io = fakeIo({ confirms: [true], inputs: [] });
    await askStep(longText, afterEmpty, deps({ io, generate: unevenGenerate() }), "<table");
    assert.match(io.confirmed[0] ?? "", /前回の続きから始めますか/);
  });
});

describe("askStep waiting for its checkpoints", () => {
  const TICKS = 50;
  const settle = async (): Promise<void> => {
    await Promise.all(
      Array.from({ length: TICKS }, () => new Promise((resolve) => setImmediate(resolve))),
    );
  };

  it("does not ask the model or the person anything more until a checkpoint is saved", async () => {
    const requests: Prompt[] = [];
    const held: State[] = [];
    const gate: { release: () => void } = { release: () => undefined };
    const opened = new Promise<void>((resolve) => {
      gate.release = resolve;
    });
    const save = async (checkpoint: State): Promise<void> => {
      held.push(checkpoint);
      await opened;
    };
    const io = fakeIo();
    const running = askStep(
      longText,
      emptyState("x"),
      deps({ io, save, generate: sectionGenerate(requests) }),
    );
    await settle();
    assert.equal(held.length, 1);
    assert.equal(requests.length, 1);
    assert.equal(io.asked.length, 0);
    gate.release();
    const state = await running;
    assert.equal(state.answers.length, 3);
  });
});

describe("askStep switching between using the model and not", () => {
  const stoppedMidway = async (): Promise<State> => {
    const { saved, save } = recorder();
    await askStep(longText, emptyState("x"), deps({ save, generate: sectionGenerate([]) }));
    return saved[0] ?? emptyState("x");
  };

  it("starts over, without offering to continue, questions half made by the model", async () => {
    const stopped = await stoppedMidway();
    const io = fakeIo({ confirms: [true], inputs: [] });
    const state = await askStep(longText, stopped, deps({ io, generate: null }));
    assert.deepEqual(io.confirmed, []);
    assert.deepEqual(state.answers, []);
  });

  it("continues, without the model, questions the model had finished making", async () => {
    const { saved, save } = recorder();
    await askStep(longText, emptyState("x"), deps({ save, generate: sectionGenerate([]) }));
    const answeredOne = saved[3] ?? emptyState("x");
    const state = await askStep(longText, answeredOne, deps({ generate: null }));
    assert.deepEqual(state.answers, saved[5]?.answers);
  });

  it("formalizeStep refuses questions stopped partway, before asking the model", async () => {
    const stopped = await stoppedMidway();
    const prompts: Prompt[] = [];
    const generate = fakeGenerate({ formalizations: [formalizationOf([], [])] }, prompts);
    await assert.rejects(
      formalizeStep(longText, stopped, deps({ generate })),
      /質問の途中で止まっています/,
    );
    assert.equal(prompts.length, 0);
  });
});

describe("askStep resuming a long document", () => {
  it("continues where it stopped, without asking the model again for read sections", async () => {
    const { saved, save } = recorder();
    await askStep(longText, emptyState("x"), deps({ save, generate: sectionGenerate([]) }));
    const stopped = saved[3];
    assert.ok(stopped !== undefined && stopped.answers.length === 1);
    const io = fakeIo({ confirms: [true], inputs: [] });
    const prompts: Prompt[] = [];
    const resumed = await askStep(
      longText,
      stopped,
      deps({ io, generate: sectionGenerate(prompts) }),
    );
    assert.equal(prompts.length, 0);
    assert.deepEqual(resumed.answers, saved[5]?.answers);
    assert.ok(io.lines.includes("（1 問は答え済みです）"));
    assert.ok(io.lines.some((line) => line.startsWith("（2/3）")));
  });

  it("asks the model only for the sections it had not read", async () => {
    const { saved, save } = recorder();
    await askStep(longText, emptyState("x"), deps({ save, generate: sectionGenerate([]) }));
    const prompts: Prompt[] = [];
    const resumed = await askStep(
      longText,
      saved[0] ?? emptyState("x"),
      deps({ generate: sectionGenerate(prompts) }),
    );
    assert.deepEqual(
      prompts.map((prompt) => /([0-9]) 番目の区切り/.exec(prompt.user)?.[1]),
      ["2", "3"],
    );
    assert.deepEqual(
      resumed.answers.map((answer) => answer.questionId),
      ["q1", "q2", "q3"],
    );
  });

  it("starts over when told not to continue, or when the text has changed", async () => {
    const { saved, save } = recorder();
    await askStep(longText, emptyState("x"), deps({ save, generate: sectionGenerate([]) }));
    const stopped = saved[3] ?? emptyState("x");
    const declined: Prompt[] = [];
    const io = fakeIo({ confirms: [false], inputs: [] });
    await askStep(longText, stopped, deps({ io, generate: sectionGenerate(declined) }));
    assert.equal(declined.length, 3);
    const edited: Prompt[] = [];
    const changed = fakeIo({ confirms: [true], inputs: [] });
    const fresh = await askStep(
      `${longText}\n第4条 申請する。`,
      stopped,
      deps({ io: changed, generate: sectionGenerate(edited) }),
    );
    assert.equal(edited.length, 4);
    assert.equal(fresh.answers.length, 4);
    assert.deepEqual(changed.confirmed, []);
  });
});
