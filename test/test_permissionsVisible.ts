import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Answer } from "../src/core/state.js";
import { formalization, run, stateOf, type Fake } from "./permissionsStepFakes.js";

const LINE_BREAK_CODE = "<U+000A>";

// Each printed line stays one line on screen, with the break shown as its code.
const assertOneLineEach = (lines: string[], expected: string): void => {
  lines.forEach((line) => assert.ok(!/[\n\r]/u.test(line), JSON.stringify(line)));
  assert.ok(
    lines.some((line) => line.includes(expected)),
    lines.join("\n"),
  );
};

const answer: Answer = {
  questionId: "q1",
  articles: ["第2条"],
  question: "在宅勤務は\nいつでもよいですか？",
  answer: "研修中で\nなければよい",
};

const sameLabels = {
  ...formalization,
  predicates: [
    { id: "Remote", label: "在宅\n勤務する" },
    { id: "Training", label: "在宅\n勤務する" },
  ],
};

const cases: { name: string; go: () => ReturnType<typeof run>; expected: string }[] = [
  {
    name: "the answers shown before sending",
    go: () => run("check", stateOf({ answers: [answer] }), {}, { agrees: false }),
    expected: `研修中で${LINE_BREAK_CODE}なければよい`,
  },
  {
    name: "why the save failed",
    go: () => run("check", stateOf(), {}, { saved: new Error("空きが\nありません") }),
    expected: `空きが${LINE_BREAK_CODE}ありません`,
  },
  {
    name: "why the agent was refused",
    go: () => {
      const gate: Fake["gate"] = { kind: "refuse", message: "止め\nました" };
      return run("check", stateOf(), {}, { gate });
    },
    expected: `止め${LINE_BREAK_CODE}ました`,
  },
  {
    name: "why the reading failed",
    go: () => run("check", stateOf(), {}, { replies: [new Error("壊れた\n答え")] }),
    expected: `壊れた${LINE_BREAK_CODE}答え`,
  },
  {
    name: "why no reading could be used",
    go: () => run("check", stateOf({ formalization: sameLabels })),
    expected: `在宅${LINE_BREAK_CODE}勤務する`,
  },
];

describe("permissionsStep shows a line break written in the data as its code", () => {
  cases.forEach(({ name, go, expected }) => {
    it(`in ${name}`, async () => {
      assertOneLineEach((await go()).lines, expected);
    });
  });

  it("while the answer is sent as it was written", async () => {
    const result = await run("check", stateOf({ answers: [answer] }));
    assert.ok(
      result.sent.some((sent) => sent.includes(JSON.stringify(answer.answer))),
      result.sent.join("\n"),
    );
  });
});
