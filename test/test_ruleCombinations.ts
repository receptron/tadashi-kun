import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { combinedClashes } from "../src/core/ruleCombinations.js";
import type { Formalization } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, rule } from "./helpers.js";

const clashesOf = (formalization: Formalization, limit?: number) =>
  combinedClashes(formalization, analyze(formalization), limit);

const PREDICATES = ["Private", "Day", "Paid", "Settle", "Abroad"];
const notPrivatePaid = rule("rule1", [lit("Private", true)], "all", [lit("Paid")]);
const dayUnpaid = rule("rule2", [lit("Day")], "all", [lit("Paid", true)]);
const each = [[lit("Private")], [lit("Private", true)], [lit("Day")], [lit("Day", true)]];

describe("combinedClashes", () => {
  it("finds two rules that clash where both conditions hold, though no assumption named it", () => {
    const formalization = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], each);
    assert.deepEqual(analyze(formalization).conflicts, []);
    const { clashes, unsearched } = clashesOf(formalization);
    assert.deepEqual(
      clashes.map((clash) => ({ pair: clash.pair, ruleIds: clash.ruleIds })),
      [{ pair: ["rule1", "rule2"], ruleIds: ["rule1", "rule2"] }],
    );
    assert.deepEqual(
      clashes[0]?.assumption.literals.map((literal) => [literal.predicate, literal.negated]),
      [
        ["Private", true],
        ["Day", false],
      ],
    );
    assert.equal(unsearched, 0);
  });

  it("uses the default assumption when the formalization names none", () => {
    const formalization = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], []);
    assert.deepEqual(
      clashesOf(formalization).clashes.map((clash) => clash.pair),
      [["rule1", "rule2"]],
    );
  });

  it("does not count one rule forbidding the other's condition as a clash", () => {
    const paidSettles = rule("rule3", [lit("Paid")], "all", [lit("Settle")]);
    const formalization = formalizationOf(PREDICATES, [dayUnpaid, paidSettles], []);
    assert.deepEqual(clashesOf(formalization).clashes, []);
  });

  it("skips a pair whose conditions cannot hold together", () => {
    const abroadPaid = rule("rule4", [lit("Abroad")], "all", [lit("Paid")]);
    const homeUnpaid = rule("rule5", [lit("Abroad", true)], "all", [lit("Paid", true)]);
    assert.deepEqual(
      clashesOf(formalizationOf(PREDICATES, [abroadPaid, homeUnpaid], [])).clashes,
      [],
    );
  });

  it("leaves out a scene an assumption already named", () => {
    const both = [...each, [lit("Private", true), lit("Day")]];
    const formalization = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], both);
    assert.equal(analyze(formalization).conflicts.length, 1);
    assert.deepEqual(clashesOf(formalization).clashes, []);
  });
});

describe("combinedClashes leaves out", () => {
  it("builds no scene on an assumption already in conflict", () => {
    const formalization = formalizationOf(
      ["X", "Y", "A"],
      [
        rule("rule1", [lit("X")], "all", [lit("Y")]),
        rule("rule2", [lit("Y")], "all", [lit("A")]),
        rule("rule3", [lit("X")], "all", [lit("A", true)]),
      ],
      [[lit("X")]],
    );
    assert.equal(analyze(formalization).conflicts.length, 1);
    assert.deepEqual(clashesOf(formalization).clashes, []);
  });

  it("pairs only rules that have a condition", () => {
    const neverPaid = rule("rule0", [], "all", [lit("Paid", true)]);
    const formalization = formalizationOf(PREDICATES, [neverPaid, notPrivatePaid], []);
    assert.deepEqual(analyze(formalization).conflicts, []);
    assert.deepEqual(clashesOf(formalization).clashes, []);
  });

  it("names the same set of clashing rules once", () => {
    const formalization = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], each);
    const pairs = clashesOf(formalization).clashes.map((clash) => clash.ruleIds.join(","));
    assert.deepEqual(pairs, [...new Set(pairs)]);
    assert.equal(pairs.length, 1);
  });

  it("counts the scenes past the limit instead of searching them", () => {
    const formalization = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], each);
    const all = clashesOf(formalization);
    const none = clashesOf(formalization, 0);
    assert.deepEqual(none.clashes, []);
    assert.ok(none.unsearched > 0);
    assert.equal(all.unsearched, 0);
  });
});
