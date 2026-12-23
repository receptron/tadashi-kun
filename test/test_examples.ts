import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  checkExample,
  describeExampleResult,
  parseExamples,
  type ExampleFormula,
  type ExampleResult,
} from "../src/core/examples.js";
import type { Literal, Rule } from "../src/core/schema.js";
import type { Assignment } from "../src/core/search.js";
import { MAX_SEARCH_PREDICATES } from "../src/core/search.js";
import { literalHolds, ruleHolds } from "../src/core/solve.js";
import {
  createRandom,
  formalizationOf,
  lit,
  randomFormalization,
  rule,
  seedFromEnv,
} from "./helpers.js";

describe("parseExamples", () => {
  it("reads one example a line, splitting only the results, and keeps the line number", () => {
    const parsed = parseExamples(
      "# 出張旅費\r\n\r\n日帰りの出張で、申請していない → 旅費は出ない\n  宿泊する → 旅費が出る、宿泊費が出る  \n",
    );
    assert.deepEqual(parsed.problems, []);
    assert.deepEqual(parsed.examples, [
      { line: 3, premise: "日帰りの出張で、申請していない", expected: ["旅費は出ない"] },
      { line: 4, premise: "宿泊する", expected: ["旅費が出る", "宿泊費が出る"] },
    ]);
  });

  it("names the line of each malformed example and keeps the good ones", () => {
    const parsed = parseExamples("出張する\nA → B → C\n → 出る\n出張 → 出る、\n出張 → 出る\n");
    assert.deepEqual(parsed.examples, [{ line: 5, premise: "出張", expected: ["出る"] }]);
    assert.equal(parsed.problems.length, 4);
    ["1行目", "2行目", "3行目", "4行目"].forEach((label, index) =>
      assert.ok(parsed.problems[index]?.startsWith(`${label}: `)),
    );
  });

  it("reads nothing from an empty file or one with only comments", () => {
    assert.deepEqual(parseExamples(""), { examples: [], problems: [] });
    assert.deepEqual(parseExamples("# だけ\n\n"), { examples: [], problems: [] });
  });
});

const PAID_RULES: Rule[] = [
  rule("rule1", [lit("DayTrip"), lit("Applied", true)], "all", [lit("Paid", true)]),
  rule("rule2", [lit("Applied")], "any", [lit("Paid"), lit("Voucher")]),
];

const kindOf = (rules: Rule[], premise: Literal[], expected: Literal[]): string =>
  checkExample(rules, { premise, expected }).kind;

describe("checkExample", () => {
  it("passes a result the rules force, and fails one they only allow", () => {
    assert.equal(
      kindOf(PAID_RULES, [lit("DayTrip"), lit("Applied", true)], [lit("Paid", true)]),
      "passed",
    );
    assert.equal(kindOf(PAID_RULES, [lit("DayTrip", true)], [lit("Paid", true)]), "failed");
  });

  it("does not take one side of a choice as forced", () => {
    assert.equal(kindOf(PAID_RULES, [lit("Applied")], [lit("Paid")]), "failed");
    assert.equal(
      kindOf(
        [...PAID_RULES, rule("r3", [], "all", [lit("Voucher", true)])],
        [lit("Applied")],
        [lit("Paid")],
      ),
      "passed",
    );
  });

  it("needs every result to be forced, and shows a counterexample for each one that is not", () => {
    const result = checkExample(PAID_RULES, {
      premise: [lit("DayTrip"), lit("Applied", true)],
      expected: [lit("Paid", true), lit("Voucher")],
    });
    assert.equal(result.kind, "failed");
    if (result.kind !== "failed") return;
    assert.deepEqual(
      result.failures.map((failure) => failure.expected),
      [lit("Voucher")],
    );
    assert.equal(result.failures[0]?.counterexample.Voucher, false);
  });

  it("calls a situation the rules rule out impossible, never a pass", () => {
    const rules = [rule("r1", [], "all", [lit("Applied")])];
    assert.equal(kindOf(rules, [lit("Applied", true)], [lit("Paid")]), "impossible");
    assert.equal(kindOf([], [lit("A"), lit("A", true)], [lit("A")]), "impossible");
  });

  it("passes a result already stated in the situation", () => {
    assert.equal(kindOf([], [lit("A")], [lit("A")]), "passed");
  });

  it("follows a result through several rules", () => {
    const chain = [
      rule("r1", [lit("A")], "all", [lit("B")]),
      rule("r2", [lit("B")], "all", [lit("C")]),
    ];
    assert.equal(kindOf(chain, [lit("A")], [lit("C")]), "passed");
  });
});

const PREDICATES = ["A", "B", "C", "D", "E"];

const everyAssignment = (ids: string[]): Assignment[] =>
  ids.reduce<Assignment[]>(
    (partial, id) =>
      partial.flatMap((assignment) => [
        { ...assignment, [id]: false },
        { ...assignment, [id]: true },
      ]),
    [{}],
  );

// The same question answered by looking at every assignment.
const byTruthTable = (ids: string[], rules: Rule[], example: ExampleFormula): string => {
  const worlds = everyAssignment(ids).filter(
    (world) =>
      rules.every((candidate) => ruleHolds(candidate, world)) &&
      example.premise.every((literal) => literalHolds(literal, world)),
  );
  if (worlds.length === 0) return "impossible";
  const forced = example.expected.every((literal) =>
    worlds.every((world) => literalHolds(literal, world)),
  );
  return forced ? "passed" : "failed";
};

const randomLiteral = (random: () => number, ids: string[]): Literal =>
  lit(ids[Math.floor(random() * ids.length)] ?? "A", random() < 0.5);

const RANDOM_CASES = 400;
const MAX_PREMISE = 3;
const MAX_EXPECTED = 2;

const satisfiesAll = (rules: Rule[], literals: Literal[], world: Assignment): boolean =>
  rules.every((candidate) => ruleHolds(candidate, world)) &&
  literals.every((literal) => literalHolds(literal, world));

describe("checkExample evidence", () => {
  it("gives every unforced result its own counterexample, and a witness of the situation", () => {
    const rules = [rule("r1", [], "any", [lit("A"), lit("B")])];
    const result = checkExample(rules, { premise: [], expected: [lit("A"), lit("B")] });
    assert.equal(result.kind, "failed");
    if (result.kind !== "failed") return;
    assert.ok(satisfiesAll(rules, [], result.witness));
    assert.deepEqual(
      result.failures.map((failure) => failure.expected),
      [lit("A"), lit("B")],
    );
    result.failures.forEach((failure) => {
      assert.ok(satisfiesAll(rules, [], failure.counterexample));
      assert.equal(literalHolds(failure.expected, failure.counterexample), false);
    });
  });

  it("reads a literal by its predicate and sign alone", () => {
    class Getter {
      constructor(private readonly id: string) {}
      get predicate(): string {
        return this.id;
      }
      get negated(): boolean {
        return false;
      }
    }
    assert.equal(kindOf([], [lit("A")], [new Getter("A")]), "passed");
  });

  it("gives a witness of the situation when it passes", () => {
    const premise = [lit("DayTrip"), lit("Applied", true)];
    const result = checkExample(PAID_RULES, { premise, expected: [lit("Paid", true)] });
    assert.equal(result.kind, "passed");
    if (result.kind !== "passed") return;
    assert.ok(satisfiesAll(PAID_RULES, premise, result.witness));
  });

  it("lets a search that is too large throw, never pass", () => {
    const ids = Array.from({ length: MAX_SEARCH_PREDICATES }, (__, index) => `P${index}`);
    const premise = ids.map((id) => lit(id));
    assert.throws(() => checkExample([], { premise, expected: [lit("Extra")] }), /上限/);
    const tooMany = [...premise, lit("Extra")];
    assert.throws(() => checkExample([], { premise: tooMany, expected: [lit("P0")] }), /上限/);
  });
});

describe("checkExample against every assignment", () => {
  const seed = seedFromEnv();
  it(`agrees with the truth table on random rules and examples (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: RANDOM_CASES }).forEach(() => {
      const formalization = randomFormalization(random);
      const ids = formalization.predicates.map((predicate) => predicate.id);
      const example = {
        premise: Array.from({ length: Math.floor(random() * (MAX_PREMISE + 1)) }, () =>
          randomLiteral(random, ids),
        ),
        expected: Array.from({ length: 1 + Math.floor(random() * MAX_EXPECTED) }, () =>
          randomLiteral(random, ids),
        ),
      };
      assert.equal(
        checkExample(formalization.rules, example).kind,
        byTruthTable(ids, formalization.rules, example),
        `seed ${seed}: ${JSON.stringify({ rules: formalization.rules, example })}`,
      );
    });
  });
});

describe("describeExampleResult", () => {
  const formalization = formalizationOf(PREDICATES, [], []);
  const source = { line: 7, premise: "出張する", expected: ["旅費が出る"] };
  const lines = (result: ExampleResult) => describeExampleResult(formalization, source, result);

  it("names the line and the example, and says pass or fail", () => {
    assert.deepEqual(lines({ kind: "passed", witness: {} }), ["合格 7行目: 出張する → 旅費が出る"]);
    assert.match(
      lines({ kind: "impossible" }).join("\n"),
      /^不合格 7行目: .*\n {2}この場面は、今の規則のもとでは起こりません/,
    );
  });

  it("shows only what the search assigned in a counterexample", () => {
    const text = lines({
      kind: "failed",
      witness: {},
      failures: [{ expected: lit("A"), counterexample: { A: false, C: true } }],
    }).join("\n");
    assert.match(
      text,
      /「A」が成り立つとは限りません。規則をすべて満たす反例:\n {4}「A」が成り立たない\n {4}「C」が成り立つ$/,
    );
    assert.equal(text.includes("「B」"), false);
  });
});
