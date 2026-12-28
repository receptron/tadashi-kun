import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import type { Prompt } from "../src/core/prompts.js";
import { READINGS_RECHECK_LINE, READINGS_SEND_QUESTION } from "../src/core/readingQuestions.js";
import type { Formalization } from "../src/core/schema.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { emptyState, type Answer, type State } from "../src/core/state.js";
import { formalizeStep, recheckStep } from "../src/node/pipeline.js";
import { createReadings } from "../src/node/readingsStep.js";
import { lit } from "./helpers.js";
import { deps, fakeGenerate, fakeIo, longText, recorder } from "./pipelineFakes.js";

// Every section's line is numbered 第1条, so only the occurrence tells them apart.
const SAME_NUMBERS = longText.replace(/第[0-9]条/gu, "第1条");

const readingOf = (n: number, negated: boolean, source = "s"): Formalization => ({
  entity: "出張",
  predicates: [{ id: `P${n}`, label: `性質${n}` }],
  rules: [
    {
      id: `rule${n}`,
      article: "第1条",
      source,
      when: [],
      then: { kind: "all", literals: [lit(`P${n}`, negated)] },
    },
  ],
  assumptions: [],
  limitations: [],
});

const firstChoosing = () => {
  const io = fakeIo();
  return { ...io, choose: async (__q: string, options: string[]) => options[0] ?? "" };
};

const notes = (answers: readonly Answer[]): string[] =>
  answers.map((answer) => /（[0-9]+つ目の第1条）/u.exec(answer.question)?.[0] ?? "");

const runAll = async (state: State, splitting: number[], prompts: Prompt[] = []) => {
  const io = firstChoosing();
  const { saved, save } = recorder();
  const formalizations = [1, 2, 3].flatMap((n) => [
    readingOf(n, false),
    readingOf(n, splitting.includes(n)),
  ]);
  const generate = fakeGenerate({ formalizations }, prompts);
  const readings = createReadings({ io, count: 2, yes: false });
  const after = await formalizeStep(SAME_NUMBERS, state, deps({ io, save, generate, readings }));
  return { after, saved };
};

describe("--readings with one number in every section", () => {
  it("keeps each section's answer, saved with its own section", async () => {
    const prompts: Prompt[] = [];
    const { after, saved } = await runAll(emptyState("x"), [1, 2, 3], prompts);
    assert.deepEqual(notes(after.answers), [
      "（1つ目の第1条）",
      "（2つ目の第1条）",
      "（3つ目の第1条）",
    ]);
    assert.deepEqual(
      saved.map((state) => state.answers.length),
      [1, 2, 3],
    );
    assert.doesNotMatch(prompts[2]?.user ?? "", /1つ目の第1条/u);
  });

  it("replaces only the answer about the line asked again on a repeat run", async () => {
    const { after: once } = await runAll(emptyState("x"), [1, 2, 3]);
    const { after: twice } = await runAll(once, [2]);
    assert.deepEqual(notes(twice.answers), [
      "（1つ目の第1条）",
      "（3つ目の第1条）",
      "（2つ目の第1条）",
    ]);
    assert.equal(twice.answers[0], once.answers[0]);
  });

  it("keeps an earlier section's answer when continuing, and sends it nowhere else", async () => {
    const { after: once } = await runAll(emptyState("x"), [1]);
    const prompts: Prompt[] = [];
    const io = firstChoosing();
    const resumed: State = {
      ...once,
      sourceDigest: sourceDigest(SAME_NUMBERS),
      formalizing: { formalization: readingOf(1, false), sectionsDone: 1, sectionCount: 3 },
    };
    const generate = fakeGenerate(
      { formalizations: [2, 3].flatMap((n) => [readingOf(n, false), readingOf(n, true)]) },
      prompts,
    );
    const readings = createReadings({ io, count: 2, yes: false });
    const after = await formalizeStep(SAME_NUMBERS, resumed, deps({ io, generate, readings }));
    assert.deepEqual(notes(after.answers), [
      "（1つ目の第1条）",
      "（2つ目の第1条）",
      "（3つ目の第1条）",
    ]);
    prompts.forEach((prompt) => assert.doesNotMatch(prompt.user, /1つ目の第1条/u));
  });
});

describe("--readings with two lines of one number in a section", () => {
  const TEXT = "第1条 甲とする。\n第1条 乙とする。";
  const both = (negated: boolean): Formalization => ({
    ...readingOf(1, false, "甲とする。"),
    predicates: [
      { id: "P1", label: "性質1" },
      { id: "P2", label: "性質2" },
    ],
    rules: [
      readingOf(1, false, "甲とする。").rules[0],
      { ...readingOf(2, negated, "乙とする。").rules[0], id: "rule2" },
    ].flatMap((rule) => (rule === undefined ? [] : [rule])),
  });

  it("asks about the line that split, quoting it, and keeps the other line's answer", async () => {
    const io = firstChoosing();
    const readings = createReadings({ io, count: 2, yes: false });
    const generate = fakeGenerate({ formalizations: [both(false), both(true)] });
    const after = await formalizeStep(TEXT, emptyState("x"), deps({ io, generate, readings }));
    assert.deepEqual(notes(after.answers), ["（2つ目の第1条）"]);
    assert.ok(io.lines.includes("  条文: 乙とする。"));
    const earlier: Answer = {
      ...after.answers[0],
      questionId: "q1",
      question: after.answers[0]?.question.replace("2つ目", "1つ目") ?? "",
      articles: ["第1条"],
      answer: "前の読み",
    };
    const again = await formalizeStep(
      TEXT,
      { ...after, answers: [earlier, ...after.answers] },
      deps({ io, generate: fakeGenerate({ formalizations: [both(false), both(true)] }), readings }),
    );
    assert.deepEqual(notes(again.answers), ["（1つ目の第1条）", "（2つ目の第1条）"]);
    assert.equal(again.answers[0]?.answer, "前の読み");
  });
});

describe("--readings: what the other readings are sent", () => {
  const TEXT = "第1条 出張する場合は、申請する。";
  const good = readingOf(1, false);
  const broken: Formalization = { ...good, predicates: [] };

  it("keeps the shape problems of the first reading out of the others", async () => {
    const prompts: Prompt[] = [];
    const io = fakeIo();
    const readings = createReadings({ io, count: 2, yes: false });
    const generate = fakeGenerate({ formalizations: [broken, good, good] }, prompts);
    await formalizeStep(TEXT, emptyState("x"), deps({ io, generate, readings }));
    assert.match(prompts[1]?.user ?? "", /predicates にありません/u);
    assert.doesNotMatch(prompts[2]?.user ?? "", /predicates にありません/u);
  });

  it("makes the formula again with the reader's correction when another reading is chosen", async () => {
    const prompts: Prompt[] = [];
    const io = fakeIo({ confirms: [false, true, true, true], inputs: ["第1条は義務です"] });
    const readings = createReadings({ io, count: 2, yes: false });
    const generate = fakeGenerate(
      { formalizations: [good, good, readingOf(1, true), readingOf(1, true)] },
      prompts,
    );
    await formalizeStep(TEXT, emptyState("x"), deps({ io, generate, readings }));
    assert.equal(prompts.length, 4);
    assert.match(prompts[3]?.user ?? "", /- 第1条は義務です/u);
  });
});

describe("--readings: a reading made again that fails", () => {
  it("stops, and saves no checkpoint for that section", async () => {
    const io = fakeIo();
    const { saved, save } = recorder();
    const readings = createReadings({ io, count: 2, yes: false });
    const generate = fakeGenerate({ formalizations: [readingOf(1, false), readingOf(1, true)] });
    await assert.rejects(
      formalizeStep(SAME_NUMBERS, emptyState("x"), deps({ io, save, generate, readings })),
    );
    assert.deepEqual(saved, []);
  });
});

describe("--readings: consent over several sections", () => {
  it("asks once, and a no stays a no for every later section", async () => {
    const prompts: Prompt[] = [];
    const io = fakeIo({ confirms: [true, false, true, true], inputs: [] });
    const readings = createReadings({ io, count: 2, yes: false });
    const generate = fakeGenerate(
      { formalizations: [1, 2, 3].map((n) => readingOf(n, false)) },
      prompts,
    );
    await formalizeStep(SAME_NUMBERS, emptyState("x"), deps({ io, generate, readings }));
    assert.equal(prompts.length, 3);
    assert.equal(io.confirmed.filter((message) => message === READINGS_SEND_QUESTION).length, 1);
  });

  it("counts every remaining section as it will be sent, after a resume", async () => {
    const prompts: Prompt[] = [];
    const io = fakeIo();
    const readings = createReadings({ io, count: 2, yes: false });
    const many = Array.from({ length: 40 }, (__unused, n) => ({
      id: `K${n}`,
      label: `既知の性質${n}`,
    }));
    const known: Formalization = { ...readingOf(9, false), predicates: many, rules: [] };
    const reuse = (n: number): Formalization => ({
      ...readingOf(n, false),
      predicates: [],
      rules: readingOf(n, false).rules.map((rule) => ({
        ...rule,
        article: `第${n}条`,
        then: { kind: "all", literals: [lit("K1")] },
      })),
    });
    const resumed: State = {
      ...emptyState("x"),
      sourceDigest: sourceDigest(longText),
      formalizing: { formalization: known, sectionsDone: 1, sectionCount: 3 },
    };
    const generate = fakeGenerate(
      { formalizations: [reuse(2), reuse(2), reuse(3), reuse(3)] },
      prompts,
    );
    await formalizeStep(longText, resumed, deps({ io, generate, readings }));
    const extras = [prompts[1], prompts[3]].reduce(
      (sum, prompt) => sum + (prompt?.user.length ?? 0),
      0,
    );
    assert.ok(
      io.lines.some((line) => line.includes(`合計約 ${extras} 文字`)),
      io.lines.join("\n"),
    );
  });
});

describe("recheckStep with --readings and changed lines", () => {
  it("formalizes the changed lines once, without comparing, and says so", async () => {
    const TEXT = "第1条 出張する場合は、申請する。\n第2条 日帰りは申請しない。";
    const prompts: Prompt[] = [];
    const io = fakeIo();
    const readings = createReadings({ io, count: 3, yes: false });
    const [, changed] = splitArticles(TEXT);
    assert.ok(changed !== undefined);
    const carried = {
      answers: [],
      formalization: readingOf(1, false),
      redo: [changed],
      removed: [],
    };
    const generate = fakeGenerate(
      {
        questions: { questions: [] },
        formalizations: [
          {
            ...readingOf(2, false),
            rules: [{ ...readingOf(2, false).rules[0], article: "第2条" }].flatMap((rule) =>
              rule.id === undefined ? [] : [rule],
            ),
          },
        ],
      },
      prompts,
    );
    await recheckStep(TEXT, emptyState("x"), carried, deps({ io, generate, readings }));
    assert.ok(io.lines.includes(READINGS_RECHECK_LINE));
    assert.equal(prompts.length, 2);
    assert.ok(!io.confirmed.includes(READINGS_SEND_QUESTION));
  });
});

describe("--readings, the formula read again checked as it is shown", () => {
  const CONFIRM = "この読み方で合っていますか？";
  const NOTICE = /読み直した式は、第1条で選んだ読み方と合いません/;

  it("puts the notice between each draft and its confirmation, the corrected one too", async () => {
    const events: string[] = [];
    const answers = [true, false, false, true];
    const io = {
      ...fakeIo(),
      print: (line: string) => events.push(`print ${line}`),
      choose: async (__q: string, options: string[]) => options[1] ?? "",
      confirm: async (message: string) => {
        events.push(`confirm ${message}`);
        return message === CONFIRM ? (answers.shift() ?? true) : true;
      },
      input: async () => "選んだ読み方で書いてください",
    };
    const first = readingOf(1, false);
    const chosen = readingOf(1, true);
    const generate = fakeGenerate({ formalizations: [first, chosen, first, first, chosen] });
    const readings = createReadings({ io, count: 2, yes: false });
    await formalizeStep("第1条 甲とする。", emptyState("x"), deps({ io, generate, readings }));
    const confirms = events.flatMap((event, index) =>
      event === `confirm ${CONFIRM}` ? [index] : [],
    );
    const drafts = confirms.slice(1);
    const before = (at: number | undefined) => events[(at ?? 0) - 1] ?? "";
    assert.equal(drafts.length, 3);
    assert.match(before(drafts[0]), NOTICE);
    assert.match(before(drafts[1]), NOTICE);
    assert.doesNotMatch(before(drafts[2]), NOTICE);
    drafts.slice(0, 2).forEach((at) => {
      assert.match(events[(at ?? 0) - 2] ?? "", /^print /);
      assert.doesNotMatch(events[(at ?? 0) - 2] ?? "", NOTICE);
    });
    assert.equal(events.filter((event) => NOTICE.test(event)).length, 2);
  });
});

const threeArticles = (negated: boolean): Formalization => ({
  ...readingOf(1, negated),
  predicates: [1, 2, 3].map((n) => ({ id: `P${n}`, label: `性質${n}` })),
  rules: [1, 2, 3].map((n) => ({
    id: `rule${n}`,
    article: `第${n}条`,
    source: "s",
    when: [],
    then: { kind: "all" as const, literals: [lit(`P${n}`, negated)] },
  })),
});

describe("--readings, written answers beside a chosen one, read again", () => {
  const CONFIRM = "この読み方で合っていますか？";

  it("says once that the written answers beside a choice were not compared, and checks the choice on every draft", async () => {
    const lines: string[] = [];
    const answers = [true, false, false, true];
    const io = {
      ...fakeIo(),
      print: (line: string) => lines.push(line),
      choose: async (question: string, options: string[]) =>
        question.startsWith("第1条") ? (options[1] ?? "") : "書いた読み方",
      confirm: async (message: string) => (message === CONFIRM ? (answers.shift() ?? true) : true),
      input: async () => "選んだ読み方で書いてください",
    };
    const first = threeArticles(false);
    const chosen = threeArticles(true);
    const generate = fakeGenerate({ formalizations: [first, chosen, first, first, chosen] });
    const readings = createReadings({ io, count: 2, yes: false });
    const text = "第1条 甲とする。\n第2条 乙とする。\n第3条 丙とする。";
    await formalizeStep(text, emptyState("x"), deps({ io, generate, readings }));
    assert.deepEqual(
      lines.filter((line) => line.includes("自分で書いた答え")),
      ["読み比べ: 第2条・第3条は自分で書いた答えなので、読み直した式と比べていません。"],
    );
    assert.deepEqual(
      lines.filter((line) => line.includes("読み直した式は、")),
      Array.from(
        { length: 2 },
        () =>
          "読み比べ: 読み直した式は、第1条で選んだ読み方と合いません。読み直した式をよく確かめてください。",
      ),
    );
  });
});
