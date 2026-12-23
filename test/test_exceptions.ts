import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildFormalizePrompt } from "../src/core/prompts.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, rule } from "./helpers.js";

const PREDICATES = ["Private", "Far", "Paid"];
const privateTrip = [lit("Private")];
const workTrip = [lit("Private", true)];

describe("the formalize prompt on exceptions", () => {
  it("puts only a written exception into the rule it excepts, and adds no unwritten priority", () => {
    const { system } = buildFormalizePrompt([], []);
    assert.match(
      system,
      /例外は、条文に明記されているとき（[^）]*前条の規定にかかわらず[^）]*）だけ式に入れます/,
    );
    assert.match(
      system,
      /例外を受ける決まりの when に、例外の条件を否定したリテラル（negated: true）を足し/,
    );
    assert.match(
      system,
      /「AかつB」なら、例外を受ける決まりを「Aでない」場合と「Bでない」場合の二つの式に分けます/,
    );
    assert.match(system, /「AかB」なら、「Aでない」「Bでない」の両方を when に足します/);
    assert.match(
      system,
      /明記されていない優先（狭い決まりが広い決まりに勝つ、後の条文が前の条文に勝つ、など）は足さない/,
    );
    assert.match(system, /例外どうしが重なっても直さず/);
  });
});

// The shapes the prompt asks for, solved: a written exception removes the conflict, an unwritten one does not.
describe("exceptions in formulas", () => {
  it("finds no conflict once the excepted rule leaves the exception out", () => {
    const paid = rule("rule1", [lit("Private", true)], "all", [lit("Paid")]);
    const unpaid = rule("rule2", [lit("Private")], "all", [lit("Paid", true)]);
    const analysis = analyze(formalizationOf(PREDICATES, [paid, unpaid], [privateTrip, workTrip]));
    assert.deepEqual(analysis.conflicts, []);
  });

  it("still finds the conflict when the narrower rule was not written as an exception", () => {
    const paid = rule("rule1", [], "all", [lit("Paid")]);
    const unpaid = rule("rule2", [lit("Private")], "all", [lit("Paid", true)]);
    const analysis = analyze(formalizationOf(PREDICATES, [paid, unpaid], [privateTrip, workTrip]));
    assert.deepEqual(
      analysis.conflicts.map((conflict) => conflict.assumption.id),
      ["assume1"],
    );
  });

  it("splits an exception on A and B into two rules, so only the case with both is left out", () => {
    const both = [lit("Private"), lit("Far")];
    const onlyPrivate = [lit("Private"), lit("Far", true)];
    const notPrivate = rule("rule1a", [lit("Private", true)], "all", [lit("Paid")]);
    const notFar = rule("rule1b", [lit("Far", true)], "all", [lit("Paid")]);
    const unpaid = rule("rule2", [lit("Private"), lit("Far")], "all", [lit("Paid", true)]);
    const analysis = analyze(
      formalizationOf(PREDICATES, [notPrivate, notFar, unpaid], [both, onlyPrivate]),
    );
    assert.deepEqual(analysis.conflicts, []);
    assert.ok(analysis.model !== null);
  });
});
