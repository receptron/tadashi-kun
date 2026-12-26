import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeCombinations } from "../src/core/combinationReport.js";
import {
  COMBINATION_LIMITS,
  combinedClashes,
  type CombinationLimits,
} from "../src/core/ruleCombinations.js";
import type { Formalization, Rule } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, pigeonsWhenA, predicatesOf, rule } from "./helpers.js";

const clashesOf = (formalization: Formalization, limits?: CombinationLimits) =>
  combinedClashes(formalization, analyze(formalization), limits);
const pairsOf = (formalization: Formalization, limits?: CombinationLimits) =>
  clashesOf(formalization, limits).clashes.map((clash) => clash.pair);

const PREDICATES = ["Private", "Day", "Paid", "Settle", "Abroad"];
const notPrivatePaid = rule("rule1", [lit("Private", true)], "all", [lit("Paid")]);
const dayUnpaid = rule("rule2", [lit("Day")], "all", [lit("Paid", true)]);
const each = [[lit("Private")], [lit("Private", true)], [lit("Day")], [lit("Day", true)]];

describe("combinedClashes", () => {
  it("finds two rules that clash where both conditions hold, though no assumption named it", () => {
    const formalization = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], each);
    assert.deepEqual(analyze(formalization).conflicts, []);
    const result = clashesOf(formalization);
    assert.deepEqual(
      result.clashes.map((clash) => ({ pair: clash.pair, ruleIds: clash.ruleIds })),
      [{ pair: ["rule1", "rule2"], ruleIds: ["rule1", "rule2"] }],
    );
    assert.deepEqual(
      result.clashes[0]?.assumption.literals.map((literal) => [literal.predicate, literal.negated]),
      [
        ["Private", true],
        ["Day", false],
      ],
    );
    assert.deepEqual([result.unsearched, result.tooLarge, result.unexamined], [0, 0, 0]);
  });

  it("uses the default assumption when the formalization names none", () => {
    const formalization = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], []);
    assert.deepEqual(pairsOf(formalization), [["rule1", "rule2"]]);
  });

  it("keeps the assumption's own literals in the scene, so a clash that needs them is found", () => {
    const rules = [
      rule("dayPaid", [lit("Day")], "all", [lit("Paid")]),
      rule("lateLimits", [lit("Late")], "any", [lit("Paid", true), lit("Settle", true)]),
      rule("abroadSettles", [lit("Abroad")], "all", [lit("Settle")]),
    ];
    const ids = [...PREDICATES, "Late"];
    assert.deepEqual(pairsOf(formalizationOf(ids, rules, [[lit("Abroad")]])), [
      ["dayPaid", "lateLimits"],
    ]);
    assert.deepEqual(pairsOf(formalizationOf(ids, rules, [[lit("Abroad", true)]])), []);
  });

  it("finds the clash of the last pair when every pair shares one scene", () => {
    const paid = Array.from({ length: 29 }, (__, index) =>
      rule(`paid${index}`, [lit("Day")], "all", [lit("Paid")]),
    );
    const unpaid = rule("unpaid", [lit("Day")], "all", [lit("Paid", true)]);
    const scenes = { ...COMBINATION_LIMITS, scenes: 1 };
    const result = clashesOf(formalizationOf(PREDICATES, [...paid, unpaid], []), scenes);
    assert.deepEqual(
      result.clashes.map((clash) => clash.pair),
      [["paid28", "unpaid"]],
    );
    assert.deepEqual([result.unsearched, result.unexamined], [0, 0]);
  });

  it("reads an assumption with a literal written twice as the same scene", () => {
    const twice = [[lit("Private", true), lit("Private", true), lit("Day")], []];
    const formalization = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], twice);
    assert.equal(analyze(formalization).conflicts.length, 1);
    assert.deepEqual(pairsOf(formalization), []);
  });
});

describe("combinedClashes leaves out", () => {
  it("one rule forbidding the other's condition", () => {
    const paidSettles = rule("rule3", [lit("Paid")], "all", [lit("Settle")]);
    assert.deepEqual(pairsOf(formalizationOf(PREDICATES, [dayUnpaid, paidSettles], [])), []);
  });

  it("a pair whose conditions cannot hold together", () => {
    const abroadPaid = rule("rule4", [lit("Abroad")], "all", [lit("Paid")]);
    const homeUnpaid = rule("rule5", [lit("Abroad", true)], "all", [lit("Paid", true)]);
    assert.deepEqual(pairsOf(formalizationOf(PREDICATES, [abroadPaid, homeUnpaid], [])), []);
  });

  it("a scene an assumption already named", () => {
    const both = [...each, [lit("Private", true), lit("Day")]];
    const formalization = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], both);
    assert.equal(analyze(formalization).conflicts.length, 1);
    assert.deepEqual(pairsOf(formalization), []);
  });

  it("scenes built on an assumption already in conflict", () => {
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
    assert.deepEqual(pairsOf(formalization), []);
  });

  it("rules without a condition, as either rule of a pair", () => {
    const neverPaid = rule("rule0", [], "all", [lit("Paid", true)]);
    const formalization = formalizationOf(PREDICATES, [neverPaid, notPrivatePaid], []);
    assert.deepEqual(analyze(formalization).conflicts, []);
    assert.deepEqual(pairsOf(formalization), []);
  });

  it("only a set of rules equal to one already reported, not one that contains it", () => {
    const rules = [
      rule("a", [lit("Abroad")], "all", [lit("Paid")]),
      rule("b", [lit("Day")], "all", [lit("Paid", true)]),
      rule("c", [lit("Private")], "all", [lit("Day")]),
    ];
    assert.deepEqual(
      clashesOf(formalizationOf(PREDICATES, rules, [])).clashes.map((clash) => clash.ruleIds),
      [
        ["a", "b"],
        ["a", "b", "c"],
      ],
    );
  });

  it("a second report of the same clashing rules", () => {
    const formalization = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], each);
    assert.equal(pairsOf(formalization).length, 1);
  });
});

const threeRules: Rule[] = [
  notPrivatePaid,
  dayUnpaid,
  rule("rule3", [lit("Abroad")], "all", [lit("Settle")]),
];

const ab = (second: Rule): Rule[] => [
  rule("a", [lit("Abroad")], "all", [lit("Paid")]),
  second,
  rule("c", [lit("Abroad")], "all", [lit("Paid", true)]),
];

describe("combinedClashes at a full scene limit", () => {
  it("does not spend the only scene on a pair whose conditions contradict", () => {
    const rules = ab(rule("b", [lit("Abroad", true)], "all", [lit("Paid")]));
    const one = { ...COMBINATION_LIMITS, scenes: 1 };
    assert.deepEqual(pairsOf(formalizationOf(PREDICATES, rules, []), one), [["a", "c"]]);
  });

  it("reuses the only scene for a later pair that builds it again", () => {
    const rules = ab(rule("b", [lit("Abroad")], "all", [lit("Paid")]));
    const result = clashesOf(formalizationOf(PREDICATES, rules, []), {
      ...COMBINATION_LIMITS,
      scenes: 1,
    });
    assert.deepEqual(
      [result.clashes.map((clash) => clash.pair), result.unsearched],
      [[["b", "c"]], 0],
    );
  });

  it("counts a scene left unsearched once, however many pairs build it", () => {
    const rules = ab(rule("b", [lit("Abroad")], "all", [lit("Paid")]));
    const none = clashesOf(formalizationOf(PREDICATES, rules, []), {
      ...COMBINATION_LIMITS,
      scenes: 0,
    });
    assert.deepEqual([none.unsearched, none.unexamined], [1, 0]);
  });
});

describe("combinedClashes limits", () => {
  it("counts pair visits per assumption past the pair limit", () => {
    const formalization = formalizationOf(PREDICATES, threeRules, [
      [lit("Settle")],
      [lit("Settle", true)],
    ]);
    const none = clashesOf(formalization, { ...COMBINATION_LIMITS, pairs: 0 });
    assert.equal(none.unexamined, 6);
  });

  it("counts distinct scenes past the scene limit instead of searching them", () => {
    const formalization = formalizationOf(PREDICATES, threeRules, []);
    const none = clashesOf(formalization, { ...COMBINATION_LIMITS, scenes: 0 });
    assert.deepEqual([none.clashes, none.unsearched, none.unexamined], [[], 3, 0]);
    const one = clashesOf(formalization, { ...COMBINATION_LIMITS, scenes: 1 });
    assert.deepEqual(
      [pairsOf(formalization, { ...COMBINATION_LIMITS, scenes: 1 }), one.unsearched],
      [[["rule1", "rule2"]], 2],
    );
  });

  it("counts pairs past the pair limit instead of looking at them", () => {
    const formalization = formalizationOf(PREDICATES, threeRules, []);
    const one = clashesOf(formalization, { ...COMBINATION_LIMITS, pairs: 1 });
    assert.deepEqual([one.clashes.length, one.unexamined], [1, 2]);
    const none = clashesOf(formalization, { ...COMBINATION_LIMITS, pairs: 0 });
    assert.deepEqual([none.clashes.length, none.unexamined], [0, 3]);
    assert.match(describeCombinations(formalization, one)[2] ?? "", /^ {2}組 1: /);
    assert.equal(
      describeCombinations(formalization, one).at(-1),
      "  組が多いため、前提ごとに数えて、残りの延べ 2 組は見ていません。",
    );
  });

  it("says what it left unsearched", () => {
    const formalization = formalizationOf(PREDICATES, threeRules, []);
    const lines = describeCombinations(formalization, {
      clashes: [],
      unsearched: 2,
      tooLarge: 1,
      unexamined: 4,
    }).join("\n");
    assert.match(lines, /調べきれなかったため、同時に効くと矛盾する組の有無は判断できません/);
    assert.match(lines, /場面が多いため、2 個の場面は調べていません/);
    assert.doesNotMatch(lines, /ほかの/);
    assert.match(lines, /1 個の場面は、調べきれる大きさを超えた/);
    assert.match(lines, /残りの延べ 4 組は見ていません/);
  });

  it("does not say nothing was found when any one count says the look was cut short", () => {
    const formalization = formalizationOf(PREDICATES, threeRules, []);
    const firstLine = (counts: { unsearched: number; tooLarge: number; unexamined: number }) =>
      describeCombinations(formalization, { clashes: [], ...counts })[2];
    const undecided = "  調べきれなかったため、同時に効くと矛盾する組の有無は判断できません。";
    assert.equal(
      firstLine({ unsearched: 0, tooLarge: 0, unexamined: 0 }),
      "  同時に効くと矛盾する組は見つかりませんでした。",
    );
    assert.equal(firstLine({ unsearched: 1, tooLarge: 0, unexamined: 0 }), undecided);
    assert.equal(firstLine({ unsearched: 0, tooLarge: 1, unexamined: 0 }), undecided);
    assert.equal(firstLine({ unsearched: 0, tooLarge: 0, unexamined: 1 }), undecided);
  });
});

describe("combinedClashes on a failing search", () => {
  it("lets an error that is not a search limit through", () => {
    const clean = formalizationOf(PREDICATES, [notPrivatePaid, dayUnpaid], []);
    const reads = { count: 0 };
    const trap: Rule = {
      ...dayUnpaid,
      get then() {
        reads.count += 1;
        if (reads.count > 1) throw new TypeError("broken rule");
        return dayUnpaid.then;
      },
    };
    const broken = { ...clean, rules: [notPrivatePaid, trap] };
    assert.throws(() => combinedClashes(broken, analyze(clean)), TypeError);
  });
});

describe("combinedClashes on a search too large to finish", () => {
  it("counts the scene and goes on instead of stopping the check", () => {
    const rules = pigeonsWhenA();
    const formalization = formalizationOf(predicatesOf(rules), rules, []);
    assert.deepEqual(analyze(formalization).conflicts, []);
    const result = clashesOf(formalization, { ...COMBINATION_LIMITS, scenes: 1 });
    assert.deepEqual([result.clashes, result.tooLarge], [[], 1]);
  });
});
