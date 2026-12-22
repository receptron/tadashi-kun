import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LEAN_FAILED_SUMMARY,
  LEAN_NOT_RUN_SUMMARY,
  LEAN_STOPPED_SUMMARY,
  resultSummary,
  type LeanOutcome,
  type LeanSummary,
} from "../src/core/resultSummary.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, rule } from "./helpers.js";

const contradicting = formalizationOf(
  ["A", "B"],
  [rule("r1", [lit("A")], "all", [lit("B")]), rule("r2", [lit("A")], "all", [lit("B", true)])],
  [[lit("A")], [lit("A"), lit("B")]],
);
const consistent = formalizationOf(["A", "B"], [rule("r1", [lit("A")], "all", [lit("B")])]);
const empty = formalizationOf(["A"], []);

const ran = (ok: boolean, skippedConflicts: number[] = []): LeanSummary => ({
  ok,
  skippedConflicts,
});

const everyOutcome: LeanOutcome[] = [null, ran(true), ran(true, [1]), ran(false), "stopped"];

const summaryOf = (formalization: typeof empty, lean: LeanOutcome): string[] =>
  resultSummary(formalization, analyze(formalization), lean);

describe("resultSummary", () => {
  it("counts the conflicts in the first line", () => {
    assert.equal(analyze(contradicting).conflicts.length, 2);
    assert.deepEqual(summaryOf(contradicting, null), [
      "結果: 式にした範囲で、矛盾が 2 件見つかりました（うち 1 件は、示された式が一つだけのものです）。",
      LEAN_NOT_RUN_SUMMARY,
    ]);
  });

  it("says no conflict was found within what was turned into rules", () => {
    assert.deepEqual(summaryOf(consistent, ran(true)), [
      "結果: 式にした範囲では、矛盾は見つかりませんでした。",
      "この結果は Lean でも確かめました。",
    ]);
  });

  it("names the conflicts Lean did not confirm, and does not claim a check when it skipped all", () => {
    assert.equal(
      summaryOf(contradicting, ran(true, [2]))[1],
      "この結果は Lean でも確かめました（矛盾 2 は、確かめを省きました）。",
    );
    assert.equal(
      summaryOf(contradicting, ran(true, [1, 2]))[1],
      "Lean での確かめは、どの矛盾についても省きました（矛盾 1・矛盾 2）。",
    );
  });

  it("says Lean did not confirm anything when its run stopped, even with no rules", () => {
    [contradicting, consistent, empty].forEach((formalization) =>
      assert.equal(summaryOf(formalization, "stopped").at(-1), LEAN_STOPPED_SUMMARY),
    );
  });

  it("tells the reader not to trust the result when Lean fails, skipped or not", () => {
    [contradicting, consistent, empty].forEach((formalization) => {
      [ran(false), ran(false, [1])].forEach((lean) =>
        assert.equal(summaryOf(formalization, lean).at(-1), LEAN_FAILED_SUMMARY),
      );
    });
  });

  it("with no rules, says nothing was checked and claims nothing about Lean unless it failed", () => {
    const headline = "結果: 式にした規則が一つもないので、矛盾は調べていません。";
    [null, ran(true), ran(true, [1])].forEach((lean) =>
      assert.deepEqual(summaryOf(empty, lean), [headline]),
    );
    assert.deepEqual(summaryOf(empty, ran(false)), [headline, LEAN_FAILED_SUMMARY]);
  });

  it("always gives the Lean line when there are rules", () => {
    [contradicting, consistent].forEach((formalization) =>
      everyOutcome.forEach((lean) => assert.equal(summaryOf(formalization, lean).length, 2)),
    );
  });
});

describe("resultSummary, conflicts one rule alone explains", () => {
  it("calls a conflict a conflict even when only one rule and an assumption are in it", () => {
    const single = formalizationOf(["A"], [rule("r1", [], "all", [lit("A", true)])], [[lit("A")]]);
    assert.deepEqual(analyze(single).conflicts[0].ruleIds, ["r1"]);
    assert.equal(
      summaryOf(single, null)[0],
      "結果: 式にした範囲で、矛盾が 1 件見つかりました（示された式が一つだけのものです）。",
    );
    const twice = formalizationOf(
      ["A"],
      [rule("r1", [], "all", [lit("A", true)])],
      [[lit("A")], [lit("A")]],
    );
    assert.equal(
      summaryOf(twice, null)[0],
      "結果: 式にした範囲で、矛盾が 2 件見つかりました（どれも、示された式が一つだけのものです）。",
    );
  });

  it("counts the single-rule ones among several", () => {
    const mixed = formalizationOf(
      ["A", "B"],
      [rule("r1", [], "all", [lit("A", true)]), rule("r2", [lit("B")], "all", [lit("A")])],
      [[lit("A")], [lit("A"), lit("B")], [lit("B")]],
    );
    assert.deepEqual(
      analyze(mixed).conflicts.map((conflict) => conflict.ruleIds.length),
      [1, 1, 2],
    );
    assert.equal(
      summaryOf(mixed, null)[0],
      "結果: 式にした範囲で、矛盾が 3 件見つかりました（うち 2 件は、示された式が一つだけのものです）。",
    );
  });

  it("says nothing more when every conflict is between rules", () => {
    const pair = formalizationOf(
      ["A", "B"],
      [rule("r1", [lit("A")], "all", [lit("B")]), rule("r2", [lit("A")], "all", [lit("B", true)])],
      [[lit("A")]],
    );
    assert.equal(summaryOf(pair, null)[0], "結果: 式にした範囲で、矛盾が 1 件見つかりました。");
  });
});

describe("resultSummary, counting the shown sets", () => {
  it("counts the sets it shows, which depend on the order of the rules", () => {
    const banA = rule("banA", [], "all", [lit("A", true)]);
    const pay = rule("pay", [lit("A")], "all", [lit("B")]);
    const noPay = rule("noPay", [], "all", [lit("B", true)]);
    const banC = rule("banC", [], "all", [lit("C", true)]);
    const ordered = (rules: (typeof banA)[]) =>
      formalizationOf(["A", "B", "C"], rules, [[lit("A")], [lit("C")]]);
    const banFirst = ordered([banA, pay, noPay, banC]);
    const banLast = ordered([pay, noPay, banA, banC]);
    assert.deepEqual(
      analyze(banFirst).conflicts.map((conflict) => conflict.ruleIds),
      [["pay", "noPay"], ["banC"]],
    );
    assert.equal(
      summaryOf(banFirst, null)[0],
      "結果: 式にした範囲で、矛盾が 2 件見つかりました（うち 1 件は、示された式が一つだけのものです）。",
    );
    assert.equal(
      summaryOf(banLast, null)[0],
      "結果: 式にした範囲で、矛盾が 2 件見つかりました（どれも、示された式が一つだけのものです）。",
    );
  });
});
