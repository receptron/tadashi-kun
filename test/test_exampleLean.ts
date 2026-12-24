import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkExample, type ExampleFormula, type ExampleResult } from "../src/core/examples.js";
import { generateExampleLean, type CheckedExample } from "../src/core/exampleLean.js";
import { MAX_LEAN_CASE_SPLITS } from "../src/core/lean.js";
import { judgeLeanRun } from "../src/core/leanOutput.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import { findLean, runLean } from "../src/node/lean.js";
import {
  createRandom,
  formalizationOf,
  lit,
  randomFormalization,
  rule,
  seedFromEnv,
} from "./helpers.js";

const leanPath = findLean(undefined, process.env);
const skipWithoutLean = leanPath === null ? "lean が見つからない" : false;
const RANDOM_FORMALIZATIONS = 4;
const EXAMPLES_PER_FORMALIZATION = 3;
const MAX_LITERALS = 2;

// 日帰りで申請していなければ支給しない。申請していれば支給する。
const TRAVEL = formalizationOf(
  ["DayTrip", "Applied", "Paid"],
  [
    rule("r1", [lit("DayTrip"), lit("Applied", true)], "all", [lit("Paid", true)]),
    rule("r2", [lit("Applied")], "all", [lit("Paid")]),
  ],
);

const PASSES: ExampleFormula = {
  premise: [lit("DayTrip"), lit("Applied", true)],
  expected: [lit("Paid", true)],
};
const FAILS: ExampleFormula = { premise: [lit("DayTrip")], expected: [lit("Paid", true)] };
const NEVER: ExampleFormula = {
  premise: [lit("Applied"), lit("Paid", true)],
  expected: [lit("DayTrip")],
};

const checked = (formalization: Formalization, formulas: ExampleFormula[]): CheckedExample[] =>
  formulas.map((formula, index) => ({
    line: index + 1,
    formula,
    result: checkExample(formalization.rules, formula),
  }));

const leanAccepts = async (
  formalization: Formalization,
  examples: CheckedExample[],
): Promise<boolean> => {
  const document = generateExampleLean(formalization, examples);
  return judgeLeanRun(
    await runLean(leanPath ?? "lean", document.source, undefined),
    document.theorems,
  ).ok;
};

describe("generateExampleLean", () => {
  it("shows a passed example can happen and rules out each result's opposite", () => {
    const document = generateExampleLean(TRAVEL, checked(TRAVEL, [PASSES]));
    assert.deepEqual(document.theorems, [
      { name: "example_line1_happens.holds", kind: "model" },
      { name: "example_line1_result_1", kind: "refutation" },
    ]);
    assert.match(document.source, /\(r1 : ∀ t : Entity,/);
    assert.doesNotMatch(document.source, /\(r2 : ∀ t : Entity,/);
  });

  it("gives a failed example a model of each counterexample", () => {
    const document = generateExampleLean(TRAVEL, checked(TRAVEL, [PASSES, FAILS]));
    assert.deepEqual(document.theorems.map((theorem) => theorem.name).slice(2), [
      "example_line2_counter_1.holds",
    ]);
    assert.match(document.source, /namespace example_line2_counter_1\n/);
    assert.match(document.source, /\(∃ t : Fin 1, \(model_DayTrip t ∧ model_Paid t\)\)/);
  });

  it("rules out the situation of an example that cannot happen", () => {
    const document = generateExampleLean(TRAVEL, checked(TRAVEL, [NEVER]));
    assert.deepEqual(document.theorems, [{ name: "example_line1_impossible", kind: "refutation" }]);
    assert.match(document.source, /#print axioms example_line1_impossible/);
  });

  it("skips a result with too many predicates to split on, and says which line", () => {
    const ids = Array.from({ length: MAX_LEAN_CASE_SPLITS + 1 }, (__, index) => `P${index}`);
    const wide = formalizationOf(ids, [
      rule(
        "r1",
        ids.slice(1).map((id) => lit(id)),
        "all",
        [lit("P0")],
      ),
    ]);
    const formula = { premise: ids.slice(1).map((id) => lit(id)), expected: [lit("P0")] };
    const document = generateExampleLean(wide, checked(wide, [formula]));
    assert.deepEqual(
      document.theorems.map((theorem) => theorem.kind),
      ["model"],
    );
    assert.equal(document.skipped.length, 1);
    assert.equal(document.skipped[0]?.line, 1);
  });
});

const randomLiterals = (random: () => number, formalization: Formalization): Literal[] =>
  Array.from({ length: 1 + Math.floor(random() * MAX_LITERALS) }, () => {
    const predicates = formalization.predicates;
    const predicate = predicates[Math.floor(random() * predicates.length)]?.id ?? "A";
    return lit(predicate, random() < 0.5);
  });

const randomExamples = (random: () => number, formalization: Formalization): ExampleFormula[] =>
  Array.from({ length: EXAMPLES_PER_FORMALIZATION }, () => ({
    premise: randomLiterals(random, formalization),
    expected: randomLiterals(random, formalization),
  }));

const withResult = (example: CheckedExample, result: ExampleResult): CheckedExample => ({
  ...example,
  result,
});

describe("generateExampleLean checked by Lean", { skip: skipWithoutLean }, () => {
  it("passes Lean for passed, failed and impossible examples", async () => {
    assert.equal(await leanAccepts(TRAVEL, checked(TRAVEL, [PASSES, FAILS, NEVER])), true);
  });

  it("passes Lean for random rules and examples", async () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    const cases = Array.from({ length: RANDOM_FORMALIZATIONS }, () => {
      const formalization = randomFormalization(random);
      return {
        formalization,
        examples: checked(formalization, randomExamples(random, formalization)),
      };
    });
    const verdicts = await Promise.all(
      cases.map(({ formalization, examples }) => leanAccepts(formalization, examples)),
    );
    assert.deepEqual(
      verdicts,
      cases.map(() => true),
      `seed ${seed}`,
    );
  });

  it("fails Lean when a failed example is written as passed", async () => {
    const [failing] = checked(TRAVEL, [FAILS]);
    assert.ok(failing !== undefined && failing.result.kind === "failed");
    const forged = withResult(failing, { kind: "passed", witness: failing.result.witness });
    assert.equal(await leanAccepts(TRAVEL, [forged]), false);
  });

  it("fails Lean when a situation that can happen is written as impossible", async () => {
    const [passing] = checked(TRAVEL, [PASSES]);
    assert.ok(passing !== undefined);
    assert.equal(await leanAccepts(TRAVEL, [withResult(passing, { kind: "impossible" })]), false);
  });

  it("fails Lean when a counterexample is outside the situation", async () => {
    const [failing] = checked(TRAVEL, [FAILS]);
    assert.ok(failing !== undefined && failing.result.kind === "failed");
    const outside = { DayTrip: false, Applied: false, Paid: false };
    const failures = failing.result.failures.map((failure) => ({
      ...failure,
      counterexample: outside,
    }));
    const forged = withResult(failing, { ...failing.result, failures });
    assert.equal(await leanAccepts(TRAVEL, [forged]), false);
  });

  it("fails Lean when a counterexample breaks a rule", async () => {
    const [failing] = checked(TRAVEL, [FAILS]);
    assert.ok(failing !== undefined && failing.result.kind === "failed");
    const brokenEntity = { DayTrip: true, Applied: true, Paid: false };
    const failures = failing.result.failures.map((failure) => ({
      ...failure,
      counterexample: brokenEntity,
    }));
    const forged = withResult(failing, { ...failing.result, failures });
    assert.equal(await leanAccepts(TRAVEL, [forged]), false);
  });
});
