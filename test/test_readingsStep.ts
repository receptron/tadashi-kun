import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { z } from "zod";
import type { Article } from "../src/core/articles.js";
import { buildFormalizePrompt, type Prompt } from "../src/core/prompts.js";
import {
  NOT_COMPARED_LINE,
  PARTLY_COMPARED_LINE,
  READINGS_DECLINED_LINE,
  READINGS_SEND_QUESTION,
  SPLITS_WARNING_HEADING,
} from "../src/core/readingQuestions.js";
import { splitQuestionText, wholeSection } from "../src/core/splitPlaces.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import type { Answer } from "../src/core/state.js";
import { validateFormalization } from "../src/core/validate.js";
import type { GenerateJson } from "../src/node/llm.js";
import { createReadings, type ReadingTask } from "../src/node/readingsStep.js";
import { SendDeclined } from "../src/node/sendGate.js";
import { lit } from "./helpers.js";
import { fakeIo } from "./pipelineFakes.js";
import { strictReply } from "./strictReply.js";

const ARTICLES: Article[] = [
  { label: "第1条", text: "出張する場合は、事前に申請する。" },
  { label: "第2条", text: "日帰りの出張は、申請を要しない。" },
];

const reading = (second: Literal): Formalization => ({
  entity: "出張",
  predicates: [
    { id: "Trip", label: "出張する" },
    { id: "Apply", label: "事前に申請する" },
    { id: "DayTrip", label: "日帰りである" },
  ],
  rules: [
    {
      id: "rule1",
      article: "第1条",
      source: "s",
      when: [lit("Trip")],
      then: { kind: "all", literals: [lit("Apply")] },
    },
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

const FIRST = reading(lit("Apply", true));
const OTHER = reading(lit("Apply"));
const BROKEN: Formalization = { ...FIRST, predicates: [] };

type Reply = Formalization | Error;

const fakeGenerate = (replies: Reply[], prompts: Prompt[]): GenerateJson =>
  (async <Schema extends z.ZodType>(schema: Schema, prompt: Prompt): Promise<z.infer<Schema>> => {
    prompts.push(prompt);
    const reply = replies.shift();
    if (reply === undefined) throw new Error("偽の言語モデルに答えが用意されていません");
    if (reply instanceof Error) throw reply;
    return strictReply(schema, reply);
  }) satisfies GenerateJson;

const SAVED: Answer = { questionId: "q4", articles: ["第1条"], question: "問", answer: "答" };

type Made = { task: ReadingTask; prompts: Prompt[]; redone: Answer[][] };

// The redo shows its draft, as the real one does, before it is returned.
const taskWith = (
  replies: Reply[],
  overrides: Partial<ReadingTask> = {},
  redoneAs: Formalization = OTHER,
): Made => {
  const prompts: Prompt[] = [];
  const redone: Answer[][] = [];
  const task: ReadingTask = {
    articles: ARTICLES,
    known: null,
    answers: { section: [SAVED], all: [SAVED] },
    section: wholeSection(ARTICLES),
    later: { count: 0, requests: () => [] },
    first: FIRST,
    corrections: [],
    attempt: {
      request: (feedback) => buildFormalizePrompt(ARTICLES, [SAVED], feedback),
      problems: validateFormalization,
    },
    generate: fakeGenerate(replies, prompts),
    redo: async (answers, shown) => {
      redone.push(answers);
      shown(redoneAs);
      return redoneAs;
    },
    ...overrides,
  };
  return { task, prompts, redone };
};

const pickFirst = (io: ReturnType<typeof fakeIo>) => ({
  ...io,
  choose: async (question: string, options: string[]) => {
    io.asked.push(question);
    return options[0];
  },
});

describe("readings: consent", () => {
  it("sends nothing and keeps the first reading when declined", async () => {
    const io = fakeIo({ confirms: [false], inputs: [] });
    const made = taskWith([OTHER]);
    const result = await createReadings({ io, count: 2, yes: false }).compare(made.task);
    assert.deepEqual(result, { formalization: FIRST, answers: [SAVED] });
    assert.equal(made.prompts.length, 0);
    assert.deepEqual(io.confirmed, [READINGS_SEND_QUESTION]);
    assert.ok(io.lines.includes(READINGS_DECLINED_LINE));
  });

  it("asks once for the whole run, before the first extra request", async () => {
    const io = fakeIo();
    const readings = createReadings({ io, count: 2, yes: false });
    await readings.compare(taskWith([FIRST]).task);
    await readings.compare(taskWith([FIRST]).task);
    assert.deepEqual(io.confirmed, [READINGS_SEND_QUESTION]);
  });

  it("is told the same corrections the first reading was given", async () => {
    const made = taskWith([FIRST], { corrections: ["第2条は例外です"] });
    await createReadings({ io: fakeIo(), count: 2, yes: false }).compare(made.task);
    assert.match(made.prompts[0]?.user ?? "", /- 第2条は例外です/);
  });
});

describe("readings: comparing", () => {
  it("binds no answer to a rule the first reading put outside the section", async () => {
    const io = fakeIo();
    const extra = FIRST.rules[0];
    assert.ok(extra !== undefined);
    const outside: Formalization = {
      ...FIRST,
      rules: [...FIRST.rules, { ...extra, id: "r9", article: "第9条" }],
    };
    const made = taskWith([FIRST], { first: outside });
    const result = await createReadings({ io, count: 2, yes: false }).compare(made.task);
    assert.deepEqual(result, { formalization: outside, answers: [SAVED] });
    assert.deepEqual(io.asked, []);
    assert.ok(io.lines.some((line) => line.includes("第9条は、この区切りにない番号")));
  });

  it("asks nothing when every reading agrees", async () => {
    const io = fakeIo();
    const made = taskWith([FIRST, FIRST]);
    const result = await createReadings({ io, count: 3, yes: false }).compare(made.task);
    assert.deepEqual(result, { formalization: FIRST, answers: [SAVED] });
    assert.deepEqual(io.asked, []);
    assert.equal(made.prompts.length, 2);
    assert.match(io.lines.at(-1) ?? "", /3 回の読みで、読み方の分かれた条文はありませんでした/);
  });

  it("saves the first reading's answer and keeps the formula when it is chosen", async () => {
    const io = fakeIo();
    const made = taskWith([OTHER]);
    const result = await createReadings({ io: pickFirst(io), count: 2, yes: false }).compare(
      made.task,
    );
    assert.equal(result.formalization, FIRST);
    assert.deepEqual(made.redone, []);
    assert.deepEqual(io.asked, [splitQuestionText("第2条")]);
    assert.equal(result.answers.length, 2);
    assert.deepEqual(result.answers[1], {
      questionId: "q5",
      articles: ["第2条"],
      question: splitQuestionText("第2条"),
      answer: "出張について「日帰りである」が成り立つならば、「事前に申請する」が成り立たない。",
    });
  });
});

describe("readings: an earlier section's predicates", () => {
  const inheriting = (others: Formalization[]) =>
    taskWith(others, {
      known: { ...FIRST, rules: [] },
      first: { ...FIRST, predicates: [] },
      attempt: {
        request: (feedback) => buildFormalizePrompt(ARTICLES, [], feedback),
        problems: () => [],
      },
    });

  it("finds a reading that uses an earlier section's predicate the same as one declaring it again", async () => {
    const io = fakeIo();
    const made = inheriting([FIRST]);
    await createReadings({ io, count: 2, yes: false }).compare(made.task);
    assert.deepEqual(io.asked, []);
    assert.match(io.lines.at(-1) ?? "", /読み方の分かれた条文はありませんでした/);
  });

  it("describes an earlier section's predicate in the options and the saved answer", async () => {
    const io = fakeIo();
    const offered: string[] = [];
    const choosing = {
      ...io,
      choose: async (__question: string, options: string[]) => {
        offered.push(...options);
        return options[0] ?? "";
      },
    };
    const made = inheriting([OTHER]);
    const result = await createReadings({ io: choosing, count: 2, yes: false }).compare(made.task);
    assert.match(offered[0] ?? "", /「事前に申請する」が成り立たない/);
    assert.match(result.answers.at(-1)?.answer ?? "", /「事前に申請する」が成り立たない/);
  });
});

describe("readings: another reading chosen", () => {
  it("reads again when one split takes the first reading and another does not", async () => {
    const io = fakeIo();
    const bothOther: Formalization = {
      ...OTHER,
      rules: OTHER.rules.map((rule) =>
        rule.id === "rule1"
          ? { ...rule, then: { kind: "all", literals: [lit("Apply", true)] } }
          : rule,
      ),
    };
    const firstThenOther = {
      ...io,
      choose: async (question: string, options: string[]) => {
        io.asked.push(question);
        return (io.asked.length === 1 ? options[0] : options[1]) ?? "";
      },
    };
    const made = taskWith([bothOther], {}, bothOther);
    await createReadings({ io: firstThenOther, count: 2, yes: false }).compare(made.task);
    assert.equal(io.asked.length, 2);
    assert.equal(made.redone.length, 1);
    assert.deepEqual(
      io.lines.filter((line) => /読み直した式/.test(line)),
      [
        "読み比べ: 読み直した式は、第1条で選んだ読み方と合いません。読み直した式をよく確かめてください。",
      ],
    );
  });

  it("reads again when the second of two options that read alike is chosen", async () => {
    const io = fakeIo();
    const alike: Formalization = {
      ...FIRST,
      predicates: [...FIRST.predicates, { id: "Apply2", label: "事前に申請する" }],
      rules: FIRST.rules.map((rule) =>
        rule.id === "rule2"
          ? { ...rule, then: { kind: "all", literals: [lit("Apply2", true)] } }
          : rule,
      ),
    };
    const made = taskWith([alike]);
    await createReadings({ io, count: 2, yes: false }).compare(made.task);
    assert.equal(made.redone.length, 1);
    const saved = made.redone[0]?.at(-1)?.answer ?? "";
    assert.doesNotMatch(saved, /つ目の読み方/);
  });
});

describe("readings: another reading chosen, read again", () => {
  it("reads the section again with the answer when another reading is chosen", async () => {
    const made = taskWith([OTHER]);
    const result = await createReadings({ io: fakeIo(), count: 2, yes: false }).compare(made.task);
    assert.equal(result.formalization, OTHER);
    assert.equal(made.redone.length, 1);
    assert.deepEqual(
      made.redone[0]?.map((answer) => answer.questionId),
      ["q4", "q5"],
    );
    assert.match(made.redone[0]?.[1]?.answer ?? "", /「事前に申請する」が成り立つ。$/);
  });

  it("reads again with what the reader wrote", async () => {
    const io = { ...fakeIo(), choose: async () => "日帰りでも申請する" };
    const made = taskWith([OTHER]);
    await createReadings({ io, count: 2, yes: false }).compare(made.task);
    assert.equal(made.redone[0]?.[1]?.answer, "日帰りでも申請する");
  });

  it("replaces an earlier comparison's answer about the same article", async () => {
    const earlier: Answer = {
      questionId: "q7",
      articles: ["第2条"],
      question: splitQuestionText("第2条"),
      answer: "古い読み",
    };
    const answers = { section: [SAVED, earlier], all: [SAVED, earlier] };
    const made = taskWith([OTHER], { answers });
    const result = await createReadings({ io: fakeIo(), count: 2, yes: false }).compare(made.task);
    assert.deepEqual(
      result.answers.map((answer) => [answer.questionId, answer.answer === "古い読み"]),
      [
        ["q4", false],
        ["q5", false],
      ],
    );
    assert.deepEqual(made.redone[0]?.length, 2);
  });
});

describe("readings: the formula read again, checked against the choice", () => {
  const notices = (lines: readonly string[]) => lines.filter((line) => /読み直した式/.test(line));

  it("says nothing when the formula read again follows the chosen reading", async () => {
    const io = fakeIo();
    await createReadings({ io, count: 2, yes: false }).compare(taskWith([OTHER]).task);
    assert.deepEqual(notices(io.lines), []);
  });

  it("names the article when the formula read again went back to the first reading", async () => {
    const io = fakeIo();
    const made = taskWith([OTHER], {}, FIRST);
    const result = await createReadings({ io, count: 2, yes: false }).compare(made.task);
    assert.deepEqual(notices(io.lines), [
      "読み比べ: 読み直した式は、第2条で選んだ読み方と合いません。読み直した式をよく確かめてください。",
    ]);
    assert.equal(result.formalization, FIRST);
    assert.match(result.answers.at(-1)?.answer ?? "", /「事前に申請する」が成り立つ。$/);
  });

  it("knows an earlier section's predicates the formula read again uses without declaring", async () => {
    const io = fakeIo();
    const made = taskWith(
      [OTHER],
      { known: { ...FIRST, rules: [] } },
      { ...OTHER, predicates: [] },
    );
    await createReadings({ io, count: 2, yes: false }).compare(made.task);
    assert.deepEqual(notices(io.lines), []);
  });

  it("does not compare a written answer, and says so", async () => {
    const io = { ...fakeIo(), choose: async () => "日帰りでも申請する" };
    const made = taskWith([OTHER], {}, FIRST);
    await createReadings({ io, count: 2, yes: false }).compare(made.task);
    assert.deepEqual(notices(io.lines), [
      "読み比べ: 第2条は自分で書いた答えなので、読み直した式と比べていません。",
    ]);
  });
});

describe("readings: with --yes", () => {
  it("uses the first reading, warns, and saves no answer", async () => {
    const io = fakeIo();
    const made = taskWith([OTHER]);
    const result = await createReadings({ io, count: 2, yes: true }).compare(made.task);
    assert.deepEqual(result, { formalization: FIRST, answers: [SAVED] });
    assert.deepEqual(io.asked, []);
    assert.deepEqual(made.redone, []);
    assert.ok(io.lines.includes(SPLITS_WARNING_HEADING));
    assert.ok(io.lines.some((line) => line.startsWith("  第2条 日帰りの出張")));
  });
});

describe("readings: readings that cannot be made", () => {
  it("leaves out a reading that failed and compares the rest", async () => {
    const io = fakeIo();
    const made = taskWith([new Error("通信が切れました"), OTHER]);
    await createReadings({ io: pickFirst(io), count: 3, yes: false }).compare(made.task);
    assert.ok(io.lines.some((line) => /1 回の読みは作れなかった.*通信が切れました/.test(line)));
    assert.deepEqual(io.asked, [splitQuestionText("第2条")]);
  });

  it("does not say nothing split when a reading timed out and the rest agree", async () => {
    const io = fakeIo();
    const made = taskWith([new Error("時間切れです"), FIRST]);
    await createReadings({ io, count: 3, yes: false }).compare(made.task);
    assert.ok(!io.lines.some((line) => line.includes("分かれた条文はありませんでした")));
    assert.ok(io.lines.includes(PARTLY_COMPARED_LINE));
  });

  it("sends a shape problem back, and gives up on a reading after the same tries", async () => {
    const io = fakeIo();
    const made = taskWith([BROKEN, BROKEN, BROKEN]);
    const result = await createReadings({ io, count: 2, yes: false }).compare(made.task);
    assert.equal(made.prompts.length, 3);
    assert.match(made.prompts[1]?.user ?? "", /述語「Trip」が predicates にありません/);
    assert.deepEqual(result, { formalization: FIRST, answers: [SAVED] });
    assert.ok(io.lines.includes(NOT_COMPARED_LINE));
  });

  it("asks a reading with a rule outside the section to fix it", async () => {
    const outside = {
      ...FIRST,
      rules: FIRST.rules.map((rule) => ({ ...rule, article: "第9条" })),
    };
    const made = taskWith([outside, FIRST]);
    await createReadings({ io: fakeIo(), count: 2, yes: false }).compare(made.task);
    assert.match(made.prompts[1]?.user ?? "", /第9条」は、この区切りにありません/);
  });

  it("stops when sending is refused rather than leaving the reading out", async () => {
    const made = taskWith([new SendDeclined()]);
    await assert.rejects(
      createReadings({ io: fakeIo(), count: 2, yes: false }).compare(made.task),
      SendDeclined,
    );
  });
});

const TWO_LINES: Article[] = [
  { label: "第1条", text: "出張する場合は、事前に申請する。" },
  { label: "第1条", text: "日帰りの出張は、申請を要しない。" },
];
const [one = "", two = ""] = TWO_LINES.map((line) => line.text);
const TWO_NAMES = ["第1条（1つ目の第1条）", "第1条（2つ目の第1条）"];
const twoLines = (first: Literal, second: Literal, sources = [one, two]): Formalization => ({
  ...FIRST,
  rules: [
    {
      id: "r1",
      article: "第1条",
      source: sources[0] ?? "",
      when: [lit("Trip")],
      then: { kind: "all", literals: [first] },
    },
    {
      id: "r2",
      article: "第1条",
      source: sources[1] ?? "",
      when: [lit("DayTrip")],
      then: { kind: "all", literals: [second] },
    },
  ],
});
const READ_A = twoLines(lit("Apply"), lit("Apply", true));
const READ_B = twoLines(lit("Apply", true), lit("Apply"));
const redoneTwoLines = async (redoneAs: Formalization): Promise<string[]> => {
  const io = fakeIo();
  const pickSecond = {
    ...io,
    choose: async (__question: string, options: string[]) => options[1] ?? "",
  };
  const made = taskWith(
    [READ_A, READ_B],
    {
      articles: TWO_LINES,
      section: wholeSection(TWO_LINES),
      first: READ_A,
      attempt: {
        request: (feedback) => buildFormalizePrompt(TWO_LINES, [], feedback),
        problems: () => [],
      },
    },
    redoneAs,
  );
  await createReadings({ io: pickSecond, count: 3, yes: false }).compare(made.task);
  assert.equal(made.redone.length, 1);
  return io.lines.filter((line) => /読み直した式/.test(line));
};

describe("readings: two answered lines of one number, read again", () => {
  it("says nothing when the formula read again follows the chosen group on both lines", async () => {
    assert.deepEqual(await redoneTwoLines(READ_B), []);
  });

  it("names only the line the formula read again went back on, whichever it is", async () => {
    const [firstBack, secondBack] = await Promise.all([
      redoneTwoLines(twoLines(lit("Apply"), lit("Apply"))),
      redoneTwoLines(twoLines(lit("Apply", true), lit("Apply", true))),
    ]);
    assert.deepEqual(firstBack, [
      `読み比べ: 読み直した式は、${TWO_NAMES[0]}で選んだ読み方と合いません。読み直した式をよく確かめてください。`,
    ]);
    assert.deepEqual(secondBack, [
      `読み比べ: 読み直した式は、${TWO_NAMES[1]}で選んだ読み方と合いません。読み直した式をよく確かめてください。`,
    ]);
  });

  it("names both lines in one notice when the formula read again cannot be placed", async () => {
    assert.deepEqual(await redoneTwoLines(twoLines(lit("Apply", true), lit("Apply"), ["?", "?"])), [
      `読み比べ: 読み直した式は、${TWO_NAMES.join("・")}のどの行の式か決められないので、選んだ読み方と合っているか確かめられませんでした。読み直した式をよく確かめてください。`,
    ]);
  });
});
