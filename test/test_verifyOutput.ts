import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { MAX_LEAN_CASE_SPLITS } from "../src/core/lean.js";
import {
  LEAN_FAILED_SUMMARY,
  LEAN_RUNNING_MESSAGE,
  LEAN_STOPPED_SUMMARY,
} from "../src/core/resultSummary.js";
import { splitArticles } from "../src/core/articles.js";
import { emptyState, type State } from "../src/core/state.js";
import { WRITE_INS_HEADING } from "../src/core/writeIns.js";
import { UNFORMALIZED_HEADING } from "../src/core/coverage.js";
import type { LeanRun } from "../src/core/leanOutput.js";
import { verifyStep } from "../src/node/pipeline.js";
import { assertInOrder } from "./cliFakes.js";
import { examplePath, formalizationOf, lit, loadExampleState, rule } from "./helpers.js";
import { deps, fakeIo } from "./pipelineFakes.js";

const leanAnswering =
  (stdout: string, exitCode = 0) =>
  async (): Promise<LeanRun> => ({ exitCode, stdout, stderr: "", timedOut: false });

const printedBy = async (
  state: State,
  runLean: ((source: string) => Promise<LeanRun>) | null,
): Promise<string> => {
  const io = fakeIo();
  await verifyStep(state, deps({ io, runLean }));
  return io.lines.join("\n");
};

const example = loadExampleState("出張規程.tadashi.json");

describe("verifyStep output", () => {
  it("says Lean is running, then gives the summary, the details and Lean's own lines", async () => {
    const text = await printedBy(
      example,
      leanAnswering("'conflict_1' depends on axioms: [propext]\n"),
    );
    assertInOrder(text, [
      LEAN_RUNNING_MESSAGE,
      "結果: 式にした範囲で、矛盾が 1 件見つかりました。",
      "この結果は Lean でも確かめました。",
      "矛盾 1: ",
      "Lean: 検査を通りました",
      "conflict_1: ",
    ]);
  });

  it("puts the summary first without Lean, and does not say Lean is running", async () => {
    const text = await printedBy(example, null);
    assert.equal(text.includes(LEAN_RUNNING_MESSAGE), false);
    assert.equal(text.includes("Lean: "), false);
    assertInOrder(text, ["結果: ", "Lean での確かめは行っていません。", "矛盾 1: "]);
  });

  it("warns in the summary when Lean fails, before the details", async () => {
    const text = await printedBy(example, leanAnswering("x.lean:1:1: error: boom\n", 1));
    assert.match(text, /ただし、Lean での確かめが通りませんでした。この結果をそのまま信じずに/);
    assertInOrder(text, [LEAN_FAILED_SUMMARY, "矛盾 1: ", "Lean: 検査を通りませんでした。"]);
  });

  it("lists a conflict Lean skipped in the summary and again with the reason below", async () => {
    const ids = Array.from({ length: MAX_LEAN_CASE_SPLITS + 1 }, (__, index) => `P${index}`);
    const wide = formalizationOf(ids, [
      rule(
        "r1",
        [],
        "all",
        ids.map((id) => lit(id)),
      ),
      rule("r2", [], "all", [lit("P0", true)]),
    ]);
    const text = await printedBy({ ...emptyState("x"), formalization: wide }, leanAnswering(""));
    assertInOrder(text, [
      "Lean での確かめは、どの矛盾についても省きました（矛盾 1）。",
      "矛盾 1: ",
      "Lean: 矛盾 1 の確認を省きました（述語が",
      "Lean: 検査を通りました",
    ]);
  });
});

describe("verifyStep output without conflicts", () => {
  it("puts the no-conflict summary before the example that satisfies every rule", async () => {
    const text = await printedBy(loadExampleState("出張規程-修正版.tadashi.json"), null);
    assertInOrder(text, [
      "結果: 式にした範囲では、矛盾は見つかりませんでした。",
      "Lean での確かめは行っていません。",
      "式にした規則と前提を全部同時に満たす例:",
    ]);
  });

  it("puts the no-rules summary before the no-rules detail", async () => {
    const text = await printedBy(
      { ...emptyState("x"), formalization: formalizationOf(["A"], []) },
      null,
    );
    assertInOrder(text, [
      "結果: 式にした規則が一つもないので、矛盾は調べていません。",
      "矛盾を調べるものがありません",
    ]);
  });
});

describe("verifyStep output with a skipped second conflict", () => {
  it("numbers the skipped conflict by its place among all conflicts", async () => {
    const ids = Array.from({ length: MAX_LEAN_CASE_SPLITS + 1 }, (__, index) => `P${index}`);
    const narrowThenWide = formalizationOf(
      ids,
      [
        rule("r1", [lit("P0")], "all", [lit("P1")]),
        rule("r2", [lit("P0")], "all", [lit("P1", true)]),
        rule(
          "r3",
          [lit("P2")],
          "all",
          ids.map((id) => lit(id)),
        ),
        rule("r4", [lit("P2")], "all", [lit("P3", true)]),
      ],
      [[lit("P0")], [lit("P2")]],
    );
    const state = { ...emptyState("x"), formalization: narrowThenWide };
    const text = await printedBy(
      state,
      leanAnswering("'conflict_1' depends on axioms: [propext]\n"),
    );
    assertInOrder(text, [
      "（矛盾 2 は、確かめを省きました）",
      "Lean: 矛盾 2 の確認を省きました（述語が",
    ]);
    assert.equal(text.includes("矛盾 1 は、確かめを省きました"), false);
  });
});

describe("verifyStep output around the Lean run", () => {
  it("has said Lean is running, and nothing of the result, while Lean runs", async () => {
    const io = fakeIo();
    const seen: string[][] = [];
    const runLean = async (): Promise<LeanRun> => {
      seen.push([...io.lines]);
      return leanAnswering("'conflict_1' depends on axioms: [propext]\n")();
    };
    await verifyStep(example, deps({ io, runLean }));
    assert.deepEqual(seen, [[LEAN_RUNNING_MESSAGE]]);
  });

  it("shows the finished analysis before the error when the Lean run throws", async () => {
    const io = fakeIo();
    const runLean = async (): Promise<LeanRun> => {
      throw new Error("用意できませんでした");
    };
    await assert.rejects(verifyStep(example, deps({ io, runLean })), /用意できませんでした/);
    const text = io.lines.join("\n");
    assert.match(text, /^Lean で結果を確かめています/);
    assert.match(text, /Lean で確かめる途中で止まったので、この結果は Lean では確かめていません/);
    assertInOrder(text, [LEAN_RUNNING_MESSAGE, "結果: ", LEAN_STOPPED_SUMMARY, "矛盾 1: "]);
    assert.equal(text.includes("Lean: 検査を"), false);
  });

  it("lists what the saved formulas left out, under the details", async () => {
    const saved = loadExampleState("出張規程-修正版.tadashi.json");
    const limitation = saved.formalization?.limitations[0] ?? "";
    assert.notEqual(limitation, "");
    const text = await printedBy(saved, null);
    assertInOrder(text, [
      "矛盾は見つかりませんでした。",
      "式に入れていないこと（ここは調べていません）:",
      `  - ${limitation}`,
    ]);
  });

  it("says nothing about left-out parts when nothing was left out", async () => {
    const plain = formalizationOf(["P"], [rule("r1", [], "all", [lit("P")])]);
    const text = await printedBy({ ...emptyState("x"), formalization: plain }, null);
    assert.equal(text.includes("式に入れていないこと"), false);
  });
});

describe("verifyStep unformalized lines", () => {
  const saved = loadExampleState("出張規程-修正版.tadashi.json");
  const articles = splitArticles(`出張規程
${readFileSync(examplePath("出張規程-修正版.txt"), "utf8")}`);

  it("lists the lines no formula copied, after what the formulas left out", async () => {
    const io = fakeIo();
    await verifyStep(saved, deps({ io, runLean: null }), articles);
    assertInOrder(io.lines.join("\n"), [
      "式に入れていないこと（ここは調べていません）:",
      UNFORMALIZED_HEADING,
      "  - 1行目 出張規程",
    ]);
  });

  it("puts the list before the Lean details and the write-in list", async () => {
    const writeIn = {
      questionId: "q9",
      articles: ["第2条"],
      question: "「速やかに」は、具体的にいつまでですか？",
      answer: "期限を書き足す（例: 3営業日以内）",
    };
    const io = fakeIo();
    const runLean = leanAnswering("'conflict_1' depends on axioms: [propext]\n");
    const state = { ...example, answers: [...example.answers, writeIn] };
    const titled = splitArticles(`出張規程\n${readFileSync(examplePath("出張規程.txt"), "utf8")}`);
    await verifyStep(state, deps({ io, runLean }), titled);
    assertInOrder(io.lines.join("\n"), [
      "矛盾 1: ",
      UNFORMALIZED_HEADING,
      "  - 1行目 出張規程",
      "Lean: 検査を通りました",
      WRITE_INS_HEADING,
    ]);
  });

  it("lists nothing when the text the formulas came from is not given", async () => {
    const text = await printedBy(saved, null);
    assert.equal(text.includes("式にしなかった条文"), false);
  });
});

describe("verifyStep write-in list", () => {
  it("ends with the answers that chose to add something, even when Lean stops", async () => {
    const writeIn = {
      questionId: "q9",
      articles: ["第2条"],
      question: "「速やかに」は、具体的にいつまでですか？",
      answer: "期限を書き足す（例: 3営業日以内）",
    };
    const state = { ...example, answers: [...example.answers, writeIn] };
    const line = `  - [第2条] ${writeIn.question} → ${writeIn.answer}`;
    const text = await printedBy(
      state,
      leanAnswering("'conflict_1' depends on axioms: [propext]\n"),
    );
    assertInOrder(text, ["矛盾 1: ", "Lean: 検査を通りました", WRITE_INS_HEADING, line]);
    assert.ok(text.endsWith(line), text);
    assert.ok((await printedBy(state, null)).endsWith(line));
    const io = fakeIo();
    const runLean = async (): Promise<LeanRun> => {
      throw new Error("用意できませんでした");
    };
    await assert.rejects(verifyStep(state, deps({ io, runLean })), /用意できませんでした/);
    assert.ok(io.lines.join("\n").endsWith(line));
  });
});

describe("verifyStep with --pairs", () => {
  const formalization = formalizationOf(
    ["Private", "Day", "Paid"],
    [
      rule("rule1", [lit("Private", true)], "all", [lit("Paid")]),
      rule("rule2", [lit("Day")], "all", [lit("Paid", true)]),
    ],
    [[lit("Private")], [lit("Private", true)], [lit("Day")], [lit("Day", true)]],
  );
  const state = { ...emptyState("x"), formalization };

  it("warns about two rules that clash only where both apply, and keeps the result", async () => {
    const io = fakeIo();
    const result = await verifyStep(state, deps({ io, runLean: null, combinations: true }));
    const text = io.lines.join("\n");
    assertInOrder(text, [
      "矛盾は見つかりませんでした",
      "--pairs",
      "組 1: rule1 と rule2",
      "rule1）",
      "rule2）",
    ]);
    assert.equal(result.analysis.conflicts.length, 0);
  });

  it("prints nothing about pairs without the option", async () => {
    const text = await printedBy(state, null);
    assert.equal(text.includes("--pairs"), false);
  });
});
