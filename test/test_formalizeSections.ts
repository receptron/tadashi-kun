import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { z } from "zod";
import { lineMarks } from "../src/core/lineMarks.js";
import type { Prompt } from "../src/core/prompts.js";
import type { Formalization } from "../src/core/schema.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { renderedLine, splitArticles } from "../src/core/articles.js";
import { SECTION_CHARS } from "../src/core/sections.js";
import { emptyState, stateSchema, type State } from "../src/core/state.js";
import type { GenerateJson } from "../src/node/llm.js";
import { askStep, formalizeStep } from "../src/node/pipeline.js";
import { examplePath, lit, loadExampleState } from "./helpers.js";
import {
  deps,
  fakeGenerate,
  fakeIo,
  longText,
  recorder,
  sectionGenerate,
} from "./pipelineFakes.js";
import { strictReply } from "./strictReply.js";

// The formalize request for 出張規程.txt with its saved answers, as taught to write comparisons; a short document must
// still send exactly this.
const MAIN_FORMALIZE_SHA256 = "07744839b86c87a5bb779e8475dc0a8bf5b8bbae0d663bacca65d4f0826d9da0";

const readingFor = (number: string, entity = "出張"): Formalization => ({
  entity,
  predicates: [
    { id: "Shared", label: "共通の性質" },
    { id: `Own${number}`, label: `性質${number}` },
  ],
  rules: [
    {
      id: `rule${number}`,
      article: `第${number}条`,
      source: "あ",
      when: [],
      then: { kind: "all", literals: [lit(`Own${number}`), lit("Shared")] },
    },
  ],
  assumptions: [{ id: `a${number}`, description: "d", literals: [] }],
  limitations: [],
});

const SECTION_ARTICLE = /## 条文\n第([0-9]+)条 /;

type Fake = {
  failIn?: string;
  entityOnce?: { section: string; entity: string };
  // Later sections use the shared predicate without listing it again, as the request allows.
  inherit?: boolean;
};

const inherited = (reading: Formalization, number: string): Formalization =>
  number === "1"
    ? reading
    : { ...reading, predicates: reading.predicates.filter((item) => item.id !== "Shared") };

// Reads each section as one rule about that section's article, sharing one predicate across all.
const formalizeGenerate = (prompts: Prompt[], fake: Fake = {}): GenerateJson =>
  (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt): Promise<z.infer<Schema>> => {
    prompts.push(prompt);
    const number = SECTION_ARTICLE.exec(prompt.user)?.[1] ?? "";
    if (number === fake.failIn) throw new Error("長すぎます");
    const wrong = fake.entityOnce?.section === number && !prompt.user.includes("前回の式");
    const reading = readingFor(number, wrong ? fake.entityOnce?.entity : undefined);
    return strictReply(schema, fake.inherit === true ? inherited(reading, number) : reading);
  }) satisfies GenerateJson;

const longState = (overrides: Partial<State> = {}): State => ({
  ...emptyState("x"),
  sourceDigest: sourceDigest(longText),
  ...overrides,
});

// What the next run reads back: the checkpoint as written to disk and decoded again.
const reloaded = (state: State | undefined): State =>
  stateSchema.parse(JSON.parse(JSON.stringify(state ?? longState())));

const run = async (
  state: State,
  fake: Fake = {},
  confirms: boolean[] = [],
  layout: string | null = null,
) => {
  const prompts: Prompt[] = [];
  const { saved, save } = recorder();
  const io = fakeIo({ confirms, inputs: [] });
  const generate = formalizeGenerate(prompts, fake);
  const result = await formalizeStep(longText, state, deps({ io, save, generate }), layout);
  return { prompts, saved, io, result };
};

const KNOWN_HEADING = "## 先の区切りで決めたこと";
const KNOWN_PREDICATES_NOTE =
  "述語（同じ性質には同じ id を使ってください。ここにある述語は predicates に入れ直さなくてかまいません。literals の predicate には、この区切りの predicates の id と、ここにある id のどちらも使えます）:";
const USED_NAMES_NOTE =
  "使った名前（rules と assumptions の id には、これと違う名前を使ってください）: ";

// The lines under the handoff heading, up to the next heading, so each line is checked in place;
// the heading must come once, so a second, contradicting block is caught too.
const knownBlock = (user: string): string[] => {
  const lines = user.split("\n");
  assert.equal(lines.filter((line) => line === KNOWN_HEADING).length, 1);
  const start = lines.indexOf(KNOWN_HEADING);
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).filter((line) => line !== "");
};

const SAME_ENTITY_NOTE = "対象: 出張（entity はこれと同じにしてください）";
const SECOND_SECTION_KNOWN = [
  SAME_ENTITY_NOTE,
  KNOWN_PREDICATES_NOTE,
  "- Shared: 共通の性質",
  "- Own1: 性質1",
  `${USED_NAMES_NOTE}rule1、a1`,
];
const THIRD_SECTION_KNOWN = [
  SAME_ENTITY_NOTE,
  KNOWN_PREDICATES_NOTE,
  "- Shared: 共通の性質",
  "- Own1: 性質1",
  "- Own2: 性質2",
  `${USED_NAMES_NOTE}rule1、rule2、a1、a2`,
];

describe("formalizeStep on a long document", () => {
  it("reads every section and merges them, sharing predicates", async () => {
    const { prompts, saved, io, result } = await run(longState());
    assert.equal(prompts.length, 3);
    assert.deepEqual(
      result.formalization?.rules.map((item) => item.id),
      ["rule1", "rule2", "rule3"],
    );
    assert.deepEqual(
      result.formalization?.predicates.map((item) => item.id),
      ["Shared", "Own1", "Own2", "Own3"],
    );
    assert.equal(result.formalizing, undefined);
    assert.deepEqual(
      saved.map((state) => state.formalizing?.sectionsDone),
      [1, 2, 3],
    );
    assert.ok(saved.every((state) => state.formalization === null));
    assert.ok(io.lines.includes("区切り 2/3 を式に直しています…"));
  });
});

describe("formalizeStep handing a long document's sections on", () => {
  it("hands each section what the sections before it decided", async () => {
    const { prompts } = await run(longState());
    assert.match(prompts[0]?.user ?? "", /3 に分けた、1 番目の区切り/);
    assert.doesNotMatch(prompts[0]?.user ?? "", /先の区切りで決めたこと/);
    assert.deepEqual(knownBlock(prompts[1]?.user ?? ""), SECOND_SECTION_KNOWN);
    assert.deepEqual(knownBlock(prompts[2]?.user ?? ""), THIRD_SECTION_KNOWN);
    prompts.forEach((prompt) => assert.match(prompt.user, /## 文章の種類\n規程/));
  });

  it("gives a section only the answers about its own lines", async () => {
    const answer = {
      questionId: "q1",
      articles: ["第2条"],
      question: "二条の質問",
      answer: "はい",
    };
    const { prompts } = await run(longState({ answers: [answer] }));
    assert.match(prompts[0]?.user ?? "", /## 書いた人の答え\n（答えなし）/);
    assert.match(prompts[1]?.user ?? "", /二条の質問 → はい/);
    assert.match(prompts[2]?.user ?? "", /## 書いた人の答え\n（答えなし）/);
  });

  it("asks again with what to fix when a section names another entity", async () => {
    const { prompts, result } = await run(longState(), {
      entityOnce: { section: "2", entity: "旅行" },
    });
    assert.equal(prompts.length, 4);
    assert.match(prompts[2]?.user ?? "", /「出張」にしてください（「旅行」/);
    assert.equal(result.formalization?.entity, "出張");
  });
});

describe("formalizeStep correcting one section of a long document", () => {
  it("reads that section again with the correction and shows it with earlier predicates", async () => {
    const prompts: Prompt[] = [];
    const io = fakeIo({ confirms: [true, false, true, true], inputs: ["二条は違う"] });
    const generate = formalizeGenerate(prompts, { inherit: true });
    await formalizeStep(longText, longState(), deps({ io, generate }));
    assert.deepEqual(
      prompts.map((prompt) => SECTION_ARTICLE.exec(prompt.user)?.[1]),
      ["1", "2", "2", "3"],
    );
    assert.match(prompts[2]?.user ?? "", /## 前回の式への書いた人の指摘\n- 二条は違う/);
    const shown = io.lines.slice(io.lines.indexOf("区切り 2/3 を式に直しています…"));
    assert.ok(shown.some((line) => line.includes("共通の性質") && line.includes("性質2")));
  });
});

describe("formalizeStep stopping partway through a long document", () => {
  it("leaves line marks out of a half-done reading, so it is never reused line by line", async () => {
    const { saved, save } = recorder();
    const generate = formalizeGenerate([], { failIn: "2" });
    const earlier = { ...longState(), lines: lineMarks(splitArticles("第1条 前の文。")) };
    await assert.rejects(formalizeStep(longText, earlier, deps({ save, generate })));
    assert.equal(saved[0]?.lines, undefined);
  });

  it("says which section it stopped in and keeps the sections before it", async () => {
    const { saved, save } = recorder();
    const generate = formalizeGenerate([], { failIn: "2" });
    await assert.rejects(
      formalizeStep(longText, longState(), deps({ save, generate })),
      /式に直すのが区切り 2\/3（第2条）で止まりました。それまでの区切りの分は保存してあるので、文章を変えずにもう一度実行すると続きから始められます。理由: 長すぎます/,
    );
    assert.deepEqual(
      saved.map((state) => state.formalizing?.sectionsDone),
      [1],
    );
  });

  it("says which section the questions stopped in", async () => {
    const failing: GenerateJson = async (_schema, prompt) => {
      if (SECTION_ARTICLE.exec(prompt.user)?.[1] === "2") throw new Error("長すぎます");
      throw new Error("ここには来ません");
    };
    const prompts: Prompt[] = [];
    const questions = sectionGenerate(prompts);
    const generate: GenerateJson = async (schema, prompt) =>
      SECTION_ARTICLE.exec(prompt.user)?.[1] === "2"
        ? failing(schema, prompt)
        : questions(schema, prompt);
    await assert.rejects(
      askStep(longText, emptyState("x"), deps({ generate })),
      /質問を作るのが区切り 2\/3（第2条）で止まりました。それまでの区切りの分は保存してあるので、文章を変えずにもう一度実行すると続きから始められます。理由: 長すぎます/,
    );
  });

  it("does not claim anything was kept when the first section fails", async () => {
    const generate = formalizeGenerate([], { failIn: "1" });
    await assert.rejects(
      formalizeStep(longText, longState(), deps({ generate })),
      (error: Error) => {
        assert.match(error.message, /区切り 1\/3（第1条）で止まりました。理由/);
        return true;
      },
    );
  });
});

describe("formalizeStep continuing a long document", () => {
  it("continues from the next section when asked to", async () => {
    const first = await run(longState());
    const { prompts, io, result } = await run(reloaded(first.saved[0]), {}, [true]);
    assert.match(io.confirmed[0] ?? "", /続きから始めますか？（3 区切りのうち 1 区切り/);
    assert.deepEqual(
      prompts.map((prompt) => SECTION_ARTICLE.exec(prompt.user)?.[1]),
      ["2", "3"],
    );
    assert.deepEqual(
      result.formalization?.rules.map((item) => item.id),
      ["rule1", "rule2", "rule3"],
    );
  });

  it("starts over when continuing is declined", async () => {
    const first = await run(longState());
    const { prompts } = await run(reloaded(first.saved[1]), {}, [false]);
    assert.equal(prompts.length, 3);
  });

  it("continues from a checkpoint saved before layouts were kept", async () => {
    const first = await run(longState());
    const { prompts, io, result } = await run(reloaded(first.saved[0]), {}, [true], "<p");
    assert.match(io.confirmed[0] ?? "", /続きから始めますか？/);
    assert.equal(prompts.length, 2);
    assert.equal(result.sourceDigest, sourceDigest(longText, "<p"));
  });

  it("starts over without asking when only the layout moved", async () => {
    const first = await run(longState(), {}, [], "<p");
    const { prompts, io } = await run(reloaded(first.saved[0]), {}, [], "<table");
    assert.equal(prompts.length, 3);
    assert.ok(!io.confirmed.some((message) => message.includes("続きから")));
  });

  it("starts over without asking when the text is not the one it was made from", async () => {
    const first = await run(longState());
    const partial = { ...reloaded(first.saved[0]), sourceDigest: sourceDigest("別の文章") };
    const { prompts, io } = await run(partial);
    assert.equal(prompts.length, 3);
    assert.ok(!io.confirmed.some((message) => message.includes("続きから")));
  });

  it("drops a half-made formula when the questions are asked again", async () => {
    const first = await run(longState());
    const asked = await askStep(longText, reloaded(first.saved[0]), deps({}));
    assert.equal(asked.formalizing, undefined);
  });
});

describe("formalizeStep on a short document", () => {
  it("sends the same single request as before", async () => {
    const prompts: Prompt[] = [];
    const example = loadExampleState("出張規程.tadashi.json");
    const text = readFileSync(examplePath("出張規程.txt"), "utf8");
    const generate = fakeGenerate(
      { formalizations: [example.formalization ?? readingFor("1")] },
      prompts,
    );
    const { saved, save } = recorder();
    const result = await formalizeStep(text, example, deps({ generate, save }));
    assert.equal(prompts.length, 1);
    assert.equal(saved.length, 0);
    assert.deepEqual(result, {
      ...example,
      sourceDigest: sourceDigest(text),
      lines: lineMarks(splitArticles(text)),
    });
    assert.equal(
      createHash("sha256").update(JSON.stringify(prompts[0])).digest("hex"),
      MAIN_FORMALIZE_SHA256,
    );
    assert.equal(result.formalizing, undefined);
  });
});

// Lines a little over a third of a section, so each section holds exactly two of them.
const LINES_PER_SECTION = 2;
const pairedText = [1, 2, 3, 4]
  .map((n) => `第${n}条 ${"い".repeat(Math.floor(SECTION_CHARS / (LINES_PER_SECTION + 1)))}。`)
  .join("\n");

const sectionBlocks = (): string[] => {
  const lines = splitArticles(pairedText).map(renderedLine);
  return [lines.slice(0, LINES_PER_SECTION), lines.slice(LINES_PER_SECTION)].map((block) =>
    block.join("\n"),
  );
};

describe("requests for sections of several lines", () => {
  it("send every line of the section and no other, when asking", async () => {
    const prompts: Prompt[] = [];
    await askStep(pairedText, emptyState("x"), deps({ generate: sectionGenerate(prompts) }));
    assert.equal(prompts.length, LINES_PER_SECTION);
    sectionBlocks().forEach((block, index) =>
      assert.ok((prompts[index]?.user ?? "").includes(`## 条文\n${block}\n\n## 怪しい箇所の候補`)),
    );
  });

  it("send every line of the section and no other, when formalizing", async () => {
    const prompts: Prompt[] = [];
    const state = { ...emptyState("x"), sourceDigest: sourceDigest(pairedText) };
    await formalizeStep(pairedText, state, deps({ generate: formalizeGenerate(prompts) }));
    assert.equal(prompts.length, LINES_PER_SECTION);
    sectionBlocks().forEach((block, index) =>
      assert.ok((prompts[index]?.user ?? "").includes(`## 条文\n${block}\n\n## 書いた人の答え`)),
    );
  });
});

describe("formalizeStep resuming at the edges", () => {
  it("keeps the answers across a restart and still routes them", async () => {
    const answer = {
      questionId: "q1",
      articles: ["第2条"],
      question: "二条の質問",
      answer: "はい",
    };
    const first = await run(longState({ answers: [answer] }));
    const { prompts, result } = await run(reloaded(first.saved[0]), {}, [true]);
    assert.match(prompts[0]?.user ?? "", /二条の質問 → はい/);
    assert.doesNotMatch(prompts[1]?.user ?? "", /二条の質問/);
    assert.deepEqual(prompts, first.prompts.slice(1));
    assert.deepEqual(result.answers, [answer]);
  });

  it("continues a run that started without any saved digest", async () => {
    const first = await run(emptyState("x"));
    const { prompts } = await run(reloaded(first.saved[0]), {}, [true]);
    assert.deepEqual(
      prompts.map((prompt) => SECTION_ARTICLE.exec(prompt.user)?.[1]),
      ["2", "3"],
    );
  });

  it("finishes from the last checkpoint without asking the model again", async () => {
    const first = await run(longState());
    const { prompts, result } = await run(reloaded(first.saved[2]), {}, [true]);
    assert.equal(prompts.length, 0);
    assert.deepEqual(
      result.formalization?.rules.map((item) => item.id),
      ["rule1", "rule2", "rule3"],
    );
    assert.equal(result.formalizing, undefined);
  });
});

describe("formalizeStep refusing what it cannot continue", () => {
  it("stops before asking the model when the saved sections were cut differently", async () => {
    const first = await run(longState());
    const shortText = "第1条 あ。";
    const cases: [string, number][] = [
      [shortText, 2],
      [pairedText, 3],
    ];
    await Promise.all(
      cases.map(async ([text, sectionCount]) => {
        const checkpoint = reloaded(first.saved[0]);
        const formalizing = checkpoint.formalizing && { ...checkpoint.formalizing, sectionCount };
        const state = { ...checkpoint, sourceDigest: sourceDigest(text), formalizing };
        const prompts: Prompt[] = [];
        await assert.rejects(
          formalizeStep(text, state, deps({ generate: formalizeGenerate(prompts) })),
          /区切り方の違う版/,
        );
        // A checkpoint saved before layouts were kept still belongs to the same text.
        await assert.rejects(
          formalizeStep(text, state, deps({ generate: formalizeGenerate(prompts) }), "<p"),
          /区切り方の違う版/,
        );
        assert.equal(prompts.length, 0);
      }),
    );
  });

  it("starts afresh instead when the sections were saved for another layout", async () => {
    const first = await run(longState());
    const checkpoint = reloaded(first.saved[0]);
    const formalizing = checkpoint.formalizing && { ...checkpoint.formalizing, sectionCount: 3 };
    const sourceDigestBefore = sourceDigest(pairedText, "<div");
    const state = { ...checkpoint, answers: [], sourceDigest: sourceDigestBefore, formalizing };
    const prompts: Prompt[] = [];
    await formalizeStep(pairedText, state, deps({ generate: formalizeGenerate(prompts) }), "<p");
    assert.ok(prompts.length > 0);
  });

  it("does not claim anything was saved when nothing saves", async () => {
    const generate = formalizeGenerate([], { failIn: "2" });
    const { save: __none, ...unsaved } = deps({ generate });
    await assert.rejects(formalizeStep(longText, longState(), unsaved), (error: Error) => {
      assert.match(error.message, /区切り 2\/3（第2条）で止まりました。理由/);
      return true;
    });
  });
});
