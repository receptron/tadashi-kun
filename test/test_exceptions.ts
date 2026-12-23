import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildFormalizePrompt } from "../src/core/prompts.js";
import type { Literal, Rule } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, rule } from "./helpers.js";

describe("the formalize prompt on exceptions", () => {
  const { system } = buildFormalizePrompt([], []);

  it("takes an exception only when it is written or the author answered so", () => {
    assert.match(
      system,
      /例外は、条文に明記されているとき（[^）]*前条の規定にかかわらず[^）]*）か、書いた人の答えで例外だと決まったときだけ/,
    );
    assert.match(
      system,
      /答えのない読み方では、明記されていない優先（狭い決まりが広い決まりに勝つ、後の条文が前の条文に勝つ、など）を足さない/,
    );
  });

  it("says how to put the exception into the rule it excepts", () => {
    assert.match(system, /「W かつ E でない なら C」にします/);
    assert.match(system, /E のリテラルそれぞれの negated を反転して作ります/);
    assert.match(
      system,
      /「AかつB」なら、W に「Aでない」を足した式と「Bでない」を足した式の二つに分け、どちらにも W と C をそのまま/,
    );
    assert.match(system, /「AかB」なら、「Aでない」「Bでない」の両方を足します/);
    assert.match(
      system,
      /E を式にできないときは、例外を受ける決まりを式にせず、limitations に書きます/,
    );
  });

  it("keeps added duties, partial exceptions and overlaps apart", () => {
    assert.match(system, /外れる結論だけを別の式に分けて条件を足し、残りの結論はそのまま/);
    assert.match(system, /義務を足すだけの文は例外ではない/);
    assert.match(system, /反対の決まりは作りません/);
    assert.match(
      system,
      /二つの例外の条件を同時に満たす対象があり得るなら、その対象を assumptions に足して/,
    );
  });
});

const CASE_PREDICATES = ["A", "B"];

// Every assignment of A and B, as assumptions assume1..assume4.
const EVERY_CASE: Literal[][] = [
  [lit("A"), lit("B")],
  [lit("A"), lit("B", true)],
  [lit("A", true), lit("B")],
  [lit("A", true), lit("B", true)],
];

// The rules oblige Paid exactly where a rule forcing ¬Paid everywhere conflicts.
const obligedCases = (rules: Rule[], cases: Literal[][]): string[] => {
  const forbid = rule("forbid", [], "all", [lit("Paid", true)]);
  const formalization = formalizationOf([...CASE_PREDICATES, "Paid"], [...rules, forbid], cases);
  return analyze(formalization).conflicts.map((conflict) => conflict.assumption.id);
};

describe("exception shapes, solved over every case", () => {
  it("leaves out only the case the exception names", () => {
    const rules = [rule("rule1", [lit("A", true)], "all", [lit("Paid")])];
    assert.deepEqual(obligedCases(rules, EVERY_CASE), ["assume3", "assume4"]);
  });

  it("flips an exception that is already negative", () => {
    const rules = [rule("rule1", [lit("A")], "all", [lit("Paid")])];
    assert.deepEqual(obligedCases(rules, EVERY_CASE), ["assume1", "assume2"]);
  });

  it("splits an exception on A and B so only the case with both is left out", () => {
    const rules = [
      rule("rule1a", [lit("A", true)], "all", [lit("Paid")]),
      rule("rule1b", [lit("B", true)], "all", [lit("Paid")]),
    ];
    assert.deepEqual(obligedCases(rules, EVERY_CASE), ["assume2", "assume3", "assume4"]);
  });

  it("leaves out every case with A or B for an exception on A or B", () => {
    const rules = [rule("rule1", [lit("A", true), lit("B", true)], "all", [lit("Paid")])];
    assert.deepEqual(obligedCases(rules, EVERY_CASE), ["assume4"]);
  });

  it("keeps the rule's own condition beside the exception", () => {
    const rules = [rule("rule1", [lit("B"), lit("A", true)], "all", [lit("Paid")])];
    assert.deepEqual(obligedCases(rules, EVERY_CASE), ["assume3"]);
  });
});

describe("conflicts around exceptions", () => {
  const PREDICATES = ["A", "B", "Paid"];

  it("finds no conflict once the excepted rule leaves the exception out", () => {
    const paid = rule("rule1", [lit("A", true)], "all", [lit("Paid")]);
    const unpaid = rule("rule2", [lit("A")], "all", [lit("Paid", true)]);
    const formalization = formalizationOf(
      PREDICATES,
      [paid, unpaid],
      [[lit("A")], [lit("A", true)]],
    );
    assert.deepEqual(analyze(formalization).conflicts, []);
  });

  it("still finds the conflict when the narrower rule was not written as an exception", () => {
    const paid = rule("rule1", [], "all", [lit("Paid")]);
    const unpaid = rule("rule2", [lit("A")], "all", [lit("Paid", true)]);
    const formalization = formalizationOf(
      PREDICATES,
      [paid, unpaid],
      [[lit("A")], [lit("A", true)]],
    );
    assert.deepEqual(
      analyze(formalization).conflicts.map((conflict) => conflict.assumption.id),
      ["assume1"],
    );
  });

  it("finds two overlapping exceptions in conflict only with a case meeting both", () => {
    const rules = [
      rule("rule1", [lit("A", true), lit("B", true)], "all", [lit("Paid")]),
      rule("rule2", [lit("A")], "all", [lit("Paid")]),
      rule("rule3", [lit("B")], "all", [lit("Paid", true)]),
    ];
    const separate = [[lit("A")], [lit("A", true)], [lit("B")], [lit("B", true)]];
    assert.deepEqual(analyze(formalizationOf(PREDICATES, rules, separate)).conflicts, []);
    const both = [...separate, [lit("A"), lit("B")]];
    assert.deepEqual(
      analyze(formalizationOf(PREDICATES, rules, both)).conflicts.map(
        (conflict) => conflict.assumption.id,
      ),
      ["assume5"],
    );
  });
});
