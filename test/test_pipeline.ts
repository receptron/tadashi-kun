import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import type { z } from "zod";
import type { Prompt } from "../src/core/prompts.js";
import { SECTION_CHARS } from "../src/core/sections.js";
import { formalizationSchema, type Formalization } from "../src/core/schema.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import {
  emptyState,
  questionListSchema,
  type QuestionList,
  type State,
} from "../src/core/state.js";
import type { GenerateJson } from "../src/node/llm.js";
import {
  askStep,
  exitCodeFor,
  formalizeStep,
  MAX_REVISIONS,
  verifyStep,
  type Deps,
  type Io,
} from "../src/node/pipeline.js";
import {
  examplePath,
  formalizationOf,
  lit,
  loadExample,
  loadExampleState,
  rule,
} from "./helpers.js";

type Script = { confirms: boolean[]; inputs: string[] };

const fakeIo = (
  script: Script = { confirms: [], inputs: [] },
): Io & { lines: string[]; confirmed: string[] } => {
  const lines: string[] = [];
  const confirmed: string[] = [];
  return {
    lines,
    confirmed,
    print: (line) => lines.push(line),
    choose: async (__question, options) => options[options.length - 1],
    confirm: async (message) => {
      confirmed.push(message);
      return script.confirms.shift() ?? true;
    },
    input: async () => script.inputs.shift() ?? "",
  };
};

const tokenize = () => [];

const fakeGenerate = (
  answers: { questions?: QuestionList; formalizations?: Formalization[] },
  prompts: Prompt[] = [],
): GenerateJson =>
  (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt): Promise<z.infer<Schema>> => {
    prompts.push(prompt);
    const value = Object.is(schema, questionListSchema)
      ? answers.questions
      : answers.formalizations?.shift();
    if (value === undefined) throw new Error("偽の言語モデルに答えが用意されていません");
    return schema.parse(value);
  }) satisfies GenerateJson;

const deps = (overrides: Partial<Deps>): Deps => ({
  io: fakeIo(),
  save: async () => undefined,
  tokenize,
  generate: null,
  runLean: null,
  ...overrides,
});

const sourceText = readFileSync(examplePath("出張規程.txt"), "utf8");

// The question request main sent for 出張規程.txt (no dictionary tokens); a short document must
// still send exactly this. Recompute on main with the request built there if it ever must change.
const MAIN_REQUEST_SHA256 = "1ad8f05a31297073919f0844720d9ca3fde5b58e079c8b0150ff0690e470f77d";

describe("askStep", () => {
  it("asks the model's questions and records the chosen answers", async () => {
    const questions: QuestionList = {
      questions: [
        {
          id: "q1",
          articles: ["第3条"],
          kind: "permission",
          question: "どちら？",
          options: ["誰もしない", "してもよい"],
          reason: "r",
        },
      ],
    };
    const io = fakeIo();
    const state = await askStep(
      sourceText,
      emptyState("出張規程.txt"),
      deps({ io, generate: fakeGenerate({ questions }) }),
    );
    assert.deepEqual(state.answers, [
      { questionId: "q1", articles: ["第3条"], question: "どちら？", answer: "してもよい" },
    ]);
    assert.deepEqual(io.lines.slice(0, 2), [
      "文章の種類: 規程（言葉の手がかりから判断しました）",
      "曖昧な箇所が 1 つあります。",
    ]);
  });

  it("clears an old formalization, since the answers changed", async () => {
    const before = loadExampleState("出張規程.tadashi.json");
    const after = await askStep("", before, deps({}));
    assert.equal(after.formalization, null);
    assert.deepEqual(after.answers, []);
  });

  it("records the text it read, replacing any earlier one", async () => {
    const before = { ...emptyState("x"), sourceDigest: sourceDigest("第1条 古い文章。") };
    const after = await askStep(sourceText, before, deps({}));
    assert.equal(after.sourceDigest, sourceDigest(sourceText));
  });
});

describe("askStep on vague amounts", () => {
  it("saves each amount question with its wording and options", async () => {
    const text = "第1条 会社は旅費をおおむね支給し、日当を若干支給する。";
    const io = { ...fakeIo(), choose: async (__q: string, options: string[]) => options[0] };
    const state = await askStep(text, emptyState("x"), deps({ io }));
    const amounts = state.answers.filter((answer) => answer.question.includes("どれだけ"));
    assert.deepEqual(
      amounts.map((answer) => [answer.question, answer.answer]),
      [
        ["「おおむね」は、どれだけを指しますか？", "数を書き足す"],
        ["「若干」は、どれだけを指しますか？", "数を書き足す"],
      ],
    );
  });
});

describe("askStep with two lines of the same number", () => {
  it("keeps a separate answer for each line, so the two can be answered differently", async () => {
    const text = "第1条 社員は速やかに上長へ報告する。\n第1条 会社は速やかに本人に通知する。";
    const picks = ["期限を書き足す（例: 3営業日以内）", "期限は決めない（目安でよい）"];
    const io = { ...fakeIo(), choose: async () => picks.shift() ?? "" };
    const state = await askStep(text, emptyState("x"), deps({ io }));
    const deadlines = state.answers.filter((answer) => answer.question.includes("いつまで"));
    assert.deepEqual(
      deadlines.map((answer) => [answer.question, answer.answer]),
      [
        [
          "（1つ目の第1条）「速やかに」は、具体的にいつまでですか？",
          "期限を書き足す（例: 3営業日以内）",
        ],
        [
          "（2つ目の第1条）「速やかに」は、具体的にいつまでですか？",
          "期限は決めない（目安でよい）",
        ],
      ],
    );
  });
});

describe("askStep with the kind of document", () => {
  it("gives the model the mechanical candidates, and keeps two deadlines as two answers", async () => {
    const text = "第1条 社員は速やかに申請し、直ちに上長へ報告する。";
    const prompts: Prompt[] = [];
    await askStep(
      text,
      emptyState("x"),
      deps({ generate: fakeGenerate({ questions: { questions: [] } }, prompts) }),
    );
    assert.match(
      prompts[0].user,
      /## 怪しい箇所の候補\n- \[第1条\] vague_deadline: 「速やかに」は/,
    );
    const state = await askStep(text, emptyState("x"), deps({}));
    const asked = state.answers.filter((answer) => answer.question.includes("具体的にいつまで"));
    assert.deepEqual(
      asked.map((answer) => answer.question),
      ["「速やかに」は、具体的にいつまでですか？", "「直ちに」は、具体的にいつまでですか？"],
    );
  });

  it("shows the kind without a model, and gives it to the model with what to look at", async () => {
    const contract = "第1条 甲は乙に業務を委託する。\n第2条 乙は速やかに甲に報告する。";
    const plain = fakeIo();
    await askStep(contract, emptyState("x"), deps({ io: plain }));
    assert.equal(plain.lines[0], "文章の種類: 契約書（言葉の手がかりから判断しました）");
    const prompts: Prompt[] = [];
    const generate = fakeGenerate({ questions: { questions: [] } }, prompts);
    await askStep(contract, emptyState("x"), deps({ generate }));
    assert.match(prompts[0].user, /## 文章の種類\n契約書（特に見るところ/);
  });
});

const longText = [1, 2, 3].map((n) => `第${n}条 ${"あ".repeat(SECTION_CHARS - 10)}。`).join("\n");

const questionFor = (article: string): QuestionList => ({
  questions: [
    {
      id: "x",
      articles: [article],
      kind: "k",
      question: `${article}？`,
      options: ["a", "b"],
      reason: "r",
    },
  ],
});

// Answers each section's request with one question about that section's first article.
const sectionGenerate = (prompts: Prompt[]): GenerateJson =>
  (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt): Promise<z.infer<Schema>> => {
    prompts.push(prompt);
    const article = /^(第[0-9]+条) /m.exec(prompt.user)?.[1] ?? "";
    return schema.parse(questionFor(article));
  }) satisfies GenerateJson;

const recorder = () => {
  const saved: State[] = [];
  return { saved, save: async (state: State) => void saved.push(state) };
};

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

describe("askStep numbering when sections give different numbers of questions", () => {
  // Questions made before the last section (3) differ from sections read (2), so numbering by
  // section would collide.
  const QUESTIONS_PER_SECTION = [3, 0, 1];
  const unevenGenerate = (): GenerateJson =>
    (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt): Promise<z.infer<Schema>> => {
      const index = Number(/、([0-9]+) 番目の区切り/.exec(prompt.user)?.[1] ?? "1") - 1;
      const [question] = questionFor(`第${index + 1}条`).questions;
      const count = QUESTIONS_PER_SECTION[index] ?? 0;
      return schema.parse({ questions: Array.from({ length: count }, () => question) });
    }) satisfies GenerateJson;
  const ids = (state: State): string[] => state.answers.map((answer) => answer.questionId);

  it("numbers by the questions made so far, not by the section", async () => {
    const state = await askStep(longText, emptyState("x"), deps({ generate: unevenGenerate() }));
    assert.deepEqual(ids(state), ["q1", "q2", "q3", "q4"]);
  });

  it("asks every question of a long document, past the per-request limit", async () => {
    const MANY_PER_SECTION = 4;
    const many = (async <Schema extends z.ZodType>(schema: Schema): Promise<z.infer<Schema>> => {
      const [question] = questionFor("第1条").questions;
      return schema.parse({ questions: Array.from({ length: MANY_PER_SECTION }, () => question) });
    }) satisfies GenerateJson;
    const { saved, save } = recorder();
    const state = await askStep(longText, emptyState("x"), deps({ save, generate: many }));
    assert.equal(ids(state).at(-1), "q12");
    const resumed = await askStep(
      longText,
      saved.find((checkpoint) => checkpoint.answers.length === 9) ?? emptyState("x"),
      deps({ generate: many }),
    );
    assert.deepEqual(ids(resumed), ids(state));
  });

  it("keeps numbering right when continuing after a section that gave none", async () => {
    const { saved, save } = recorder();
    await askStep(longText, emptyState("x"), deps({ save, generate: unevenGenerate() }));
    const afterEmpty = saved.find((state) => state.progress?.sectionsRead === 2);
    assert.ok(afterEmpty);
    const io = fakeIo({ confirms: [true], inputs: [] });
    const state = await askStep(longText, afterEmpty, deps({ io, generate: unevenGenerate() }));
    assert.deepEqual(ids(state), ["q1", "q2", "q3", "q4"]);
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

describe("askStep and formalizeStep on numbered items", () => {
  it("name each item by the same label when saving, prompting and listing", async () => {
    const text = "1. 速やかに送る。\n② 保管する。";
    const io = { ...fakeIo(), choose: async (__q: string, options: string[]) => options[0] };
    const asked = await askStep(text, emptyState("x"), deps({ io }));
    assert.deepEqual(
      asked.answers.map((answer) => answer.articles),
      [["1.（1行目）"]],
    );
    const first = {
      ...rule("r", [], "all", [lit("A")]),
      article: "1.（1行目）",
      source: "速やかに送る。",
    };
    const prompts: Prompt[] = [];
    const listed = fakeIo();
    const generate = fakeGenerate({ formalizations: [formalizationOf(["A"], [first])] }, prompts);
    await formalizeStep(text, asked, deps({ io: listed, generate }));
    assert.ok(prompts[0].user.includes("1.（1行目） 速やかに送る。\n②（2行目） 保管する。"));
    assert.ok(prompts[0].user.includes("- [1.（1行目）] "));
    assert.deepEqual(
      listed.lines.filter((line) => line.includes("式にしなかった条文")),
      ["  （式にしなかった条文）②（2行目） 保管する。"],
    );
  });
});

describe("formalizeStep", () => {
  it("tells the model the kind of document, and names the articles no rule covers", async () => {
    const formalization = loadExample("出張規程.tadashi.json");
    const partial = { ...formalization, rules: formalization.rules.slice(1) };
    const prompts: Prompt[] = [];
    const io = fakeIo();
    const generate = fakeGenerate({ formalizations: [partial] }, prompts);
    await formalizeStep(sourceText, emptyState("x"), deps({ io, generate }));
    assert.match(prompts[0].user, /## 文章の種類\n規程/);
    const leftOut = io.lines.filter((line) => line.includes("式にしなかった条文"));
    assert.deepEqual(leftOut, [
      `  （式にしなかった条文）${formalization.rules[0].article} ${formalization.rules[0].source}`,
    ]);
  });

  it("lists every article no rule covers, in order, before asking to confirm", async () => {
    const text = "お知らせ\n① ご利用ありがとうございます。";
    const shown: string[][] = [];
    const io = fakeIo();
    const confirming = {
      ...io,
      confirm: async () => {
        shown.push(io.lines.filter((line) => line.includes("式にしなかった条文")));
        return true;
      },
    };
    const generate = fakeGenerate({ formalizations: [formalizationOf([], [])] });
    await formalizeStep(text, emptyState("x"), deps({ io: confirming, generate }));
    assert.deepEqual(shown, [
      [
        "  （式にしなかった条文）1行目 お知らせ",
        "  （式にしなかった条文）①（2行目） ご利用ありがとうございます。",
      ],
    ]);
  });

  it("records the text it read", async () => {
    const formalization = loadExample("出張規程.tadashi.json");
    const generate = fakeGenerate({ formalizations: [formalization] });
    const after = await formalizeStep(sourceText, emptyState("x"), deps({ generate }));
    assert.equal(after.sourceDigest, sourceDigest(sourceText));
  });

  it("refuses answers given for a different text, before calling the model", async () => {
    const prompts: Prompt[] = [];
    const generate = fakeGenerate({ formalizations: [] }, prompts);
    const stale = {
      ...loadExampleState("出張規程.tadashi.json"),
      sourceDigest: sourceDigest("第1条 別の文章。"),
    };
    await assert.rejects(formalizeStep(sourceText, stale, deps({ generate })), /前の文章/);
    const answersOnly = { ...stale, formalization: null };
    await assert.rejects(formalizeStep(sourceText, answersOnly, deps({ generate })), /前の文章/);
    assert.equal(prompts.length, 0);
  });

  it("rebuilds a formula for a changed text when no answers were saved", async () => {
    const rebuilt = loadExample("出張規程.tadashi.json");
    const generate = fakeGenerate({ formalizations: [rebuilt] });
    const formulaOnly = {
      ...loadExampleState("出張規程-修正版.tadashi.json"),
      answers: [],
      sourceDigest: sourceDigest("第1条 別の文章。"),
    };
    const after = await formalizeStep(sourceText, formulaOnly, deps({ generate }));
    assert.equal(after.sourceDigest, sourceDigest(sourceText));
    assert.deepEqual(after.formalization, rebuilt);
  });

  it("accepts answers whose text is the same or was never recorded", async () => {
    const rebuilt = loadExample("出張規程-修正版.tadashi.json");
    const answered = loadExampleState("出張規程.tadashi.json");
    const expectedAnswers = loadExampleState("出張規程.tadashi.json").answers;
    const states = [answered, { ...answered, sourceDigest: sourceDigest(`\n${sourceText}`) }];
    await Promise.all(
      states.map(async (state) => {
        const prompts: Prompt[] = [];
        const generate = fakeGenerate({ formalizations: [rebuilt] }, prompts);
        const after = await formalizeStep(sourceText, state, deps({ generate }));
        assert.equal(after.sourceDigest, sourceDigest(sourceText));
        assert.deepEqual(after.formalization, rebuilt);
        assert.deepEqual(after.answers, expectedAnswers);
        const prompt = prompts[0]?.user ?? "";
        expectedAnswers.forEach(({ answer }) => assert.ok(prompt.includes(answer), answer));
      }),
    );
  });

  it("needs a language model", async () => {
    await assert.rejects(
      formalizeStep(sourceText, emptyState("x"), deps({})),
      /言語モデルが要ります/,
    );
  });

  it("passes the writer's correction into the next attempt", async () => {
    const good = loadExample("出張規程.tadashi.json");
    const prompts: Prompt[] = [];
    const generate = fakeGenerate({ formalizations: [good, good] }, prompts);
    const io = fakeIo({ confirms: [false, true], inputs: ["第3条の読みが違う"] });
    const state = await formalizeStep(sourceText, emptyState("x"), deps({ io, generate }));
    assert.deepEqual(state.formalization, good);
    assert.equal(prompts.length, 2);
    assert.match(prompts[1].user, /第3条の読みが違う/);
  });

  it("feeds validation problems back without asking the writer", async () => {
    const broken = formalizationOf(["A"], [], []);
    const invalid = { ...broken, predicates: [...broken.predicates, { id: "A", label: "重複" }] };
    const prompts: Prompt[] = [];
    const generate = fakeGenerate({ formalizations: [invalid, broken] }, prompts);
    const state = await formalizeStep(sourceText, emptyState("x"), deps({ generate }));
    assert.deepEqual(state.formalization, broken);
    assert.match(prompts[1].user, /重複しています/);
  });

  it(`gives up after ${MAX_REVISIONS} rejected readings`, async () => {
    const good = loadExample("出張規程.tadashi.json");
    const generate = fakeGenerate({
      formalizations: Array.from({ length: MAX_REVISIONS }, () => good),
    });
    const io = fakeIo({ confirms: Array.from({ length: MAX_REVISIONS }, () => false), inputs: [] });
    await assert.rejects(
      formalizeStep(sourceText, emptyState("x"), deps({ io, generate })),
      /決まりませんでした/,
    );
  });

  it("checks the model's output against the schema", () => {
    assert.equal(formalizationSchema.safeParse({}).success, false);
  });
});

describe("verifyStep", () => {
  const leanOk = async () => ({
    exitCode: 0,
    stdout:
      "'conflict_1' depends on axioms: [propext]\n'consistent' depends on axioms: [propext]\n",
    stderr: "",
    timedOut: false,
  });
  const leanBroken = async () => ({
    exitCode: 1,
    stdout: "x.lean:1:1: error: boom\n",
    stderr: "",
    timedOut: false,
  });

  it("returns 1 for a conflict that Lean confirms", async () => {
    const result = await verifyStep(
      loadExampleState("出張規程.tadashi.json"),
      deps({ runLean: leanOk }),
    );
    assert.equal(exitCodeFor(result), 1);
  });

  it("returns 0 for consistent rules, and 2 when Lean rejects the file", async () => {
    const fixed = loadExampleState("出張規程-修正版.tadashi.json");
    assert.equal(exitCodeFor(await verifyStep(fixed, deps({ runLean: leanOk }))), 0);
    assert.equal(exitCodeFor(await verifyStep(fixed, deps({ runLean: leanBroken }))), 2);
  });

  it("works without Lean, and refuses a state with no formalization", async () => {
    assert.equal(
      exitCodeFor(await verifyStep(loadExampleState("出張規程.tadashi.json"), deps({}))),
      1,
    );
    await assert.rejects(verifyStep(emptyState("x"), deps({})), /まだ論理式がありません/);
  });

  it("refuses a saved formula whose assumption contradicts itself", async () => {
    const broken = formalizationOf(["A"], [], [[lit("A"), lit("A", true)]]);
    const saved = { ...emptyState("x"), formalization: broken };
    await assert.rejects(verifyStep(saved, deps({})), /前提「assume1」が、同じ性質を/);
  });
});
