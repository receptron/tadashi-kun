import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_LEAN_CASE_SPLITS } from "../src/core/lean.js";
import { LEAN_FAILED_SUMMARY, LEAN_RUNNING_MESSAGE } from "../src/core/resultSummary.js";
import { emptyState, type State } from "../src/core/state.js";
import type { LeanRun } from "../src/core/leanOutput.js";
import { verifyStep } from "../src/node/pipeline.js";
import { assertInOrder } from "./cliFakes.js";
import { formalizationOf, lit, loadExampleState, rule } from "./helpers.js";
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

describe("verifyStep output", () => {
  const example = loadExampleState("出張規程.tadashi.json");

  it("says Lean is running, then gives the summary, the details and Lean's own lines", async () => {
    const text = await printedBy(
      example,
      leanAnswering("'conflict_1' depends on axioms: [propext]\n"),
    );
    assertInOrder(text, [
      LEAN_RUNNING_MESSAGE,
      "結果: 条文どうしの矛盾が 1 件見つかりました。",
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
      "（矛盾 1 は、確かめを省きました）",
      "矛盾 1: ",
      "Lean: 矛盾 1 の確認を省きました（述語が",
      "Lean: 検査を通りました",
    ]);
  });
});
