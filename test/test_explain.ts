import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  describeAnalysis,
  describeAssumption,
  describeFormalization,
  describeRule,
  NO_RULES_MESSAGE,
} from "../src/core/explain.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, loadExample, rule } from "./helpers.js";

describe("describeRule", () => {
  const formalization = loadExample("出張規程.tadashi.json");

  it("turns a rule back into Japanese", () => {
    const [rule1] = formalization.rules;
    assert.equal(
      describeRule(formalization, rule1),
      "出張について「日帰りである」が成り立たないならば、「事前に申請されている」が成り立つ。",
    );
  });

  it("reads `any` as または, an unconditional rule as どの…も, and an empty `any` as forbidding", () => {
    const sample = formalizationOf(["A", "B"], []);
    assert.equal(
      describeRule(sample, rule("r", [], "any", [lit("A"), lit("B")])),
      "どの対象も、「A」が成り立つ、または「B」が成り立つ。",
    );
    assert.equal(
      describeRule(sample, rule("r", [lit("A")], "any", [])),
      "対象について「A」が成り立つならば、そのような対象はあってはならない。",
    );
  });

  it("describes assumptions with and without literals", () => {
    const sample = formalizationOf(["A"], [], [[], [lit("A", true)]]);
    assert.equal(describeAssumption(sample, sample.assumptions[0]), "対象が少なくとも一つある。");
    assert.equal(
      describeAssumption(sample, sample.assumptions[1]),
      "「A」が成り立たない対象が、少なくとも一つある。",
    );
  });

  it("lists every rule and assumption", () => {
    assert.equal(
      describeFormalization(formalization).length,
      formalization.rules.length + formalization.assumptions.length,
    );
  });
});

describe("describeAnalysis", () => {
  it("names the rules a conflict does not need", () => {
    const formalization = loadExample("出張規程.tadashi.json");
    const lines = describeAnalysis(formalization, analyze(formalization));
    assert.match(lines[0], /^矛盾 1: 前提「日帰りの出張が少なくとも一件ある」/);
    assert.ok(lines.includes("  この矛盾を示すのに、第1条（rule1）は要りません。"));
  });

  it("shows the model when there is no conflict", () => {
    const formalization = loadExample("出張規程-修正版.tadashi.json");
    const lines = describeAnalysis(formalization, analyze(formalization));
    assert.equal(lines[0], "矛盾は見つかりませんでした。式にした規則と前提を全部同時に満たす例:");
    assert.equal(lines.length, 3);
  });

  it("says there is nothing to check when no rule was formalized", () => {
    const empty = formalizationOf([], []);
    assert.deepEqual(describeAnalysis(empty, analyze(empty)), [NO_RULES_MESSAGE]);
    assert.match(NO_RULES_MESSAGE, /^式にした規則が一つもないので、矛盾を調べるものがありません。/);
  });

  it("says a conflict needs every formalized rule when it does", () => {
    const both = formalizationOf(
      ["A"],
      [rule("r1", [], "all", [lit("A")]), rule("r2", [], "all", [lit("A", true)])],
    );
    const lines = describeAnalysis(both, analyze(both));
    assert.equal(lines.at(-1), "  この矛盾を示すには、式にした全部の規則が要ります。");
  });
});
