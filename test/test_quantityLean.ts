import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateExampleLean } from "../src/core/exampleLean.js";
import { checkExample } from "../src/core/examples.js";
import { generateLean, MAX_LEAN_CASE_SPLITS, type LeanTheorem } from "../src/core/lean.js";
import { judgeLeanRun } from "../src/core/leanOutput.js";
import { comparisonsOf } from "../src/core/quantities.js";
import type { Formalization } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { findLean, runLean } from "../src/node/lean.js";
import { createRandom, lit, rule, seedFromEnv } from "./helpers.js";
import { compared, comparedFormalization, randomComparedFormalization } from "./quantityHelpers.js";

const leanPath = findLean(undefined, process.env);
const skipWithoutLean = leanPath === null ? "lean が見つからない" : false;
const RANDOM_LEAN_CASES = 6;

const over = compared("Over30000", ">", 30000);
const from50000 = compared("From50000", ">=", 50000);
const notMinus = compared("NotMinus40000", "!=", -40000);

// The plain predicate named Int would hide Lean's integers if the type were written bare.
const thresholds = (assumptions: Parameters<typeof comparedFormalization>[3]): Formalization =>
  comparedFormalization(
    ["Approved", "Int"],
    [over, from50000, notMinus],
    [
      rule("r1", [lit("Over30000")], "all", [lit("Approved")]),
      rule("r2", [lit("From50000"), lit("Int")], "all", [lit("Approved", true)]),
    ],
    assumptions,
  );

const conflicting = thresholds([[lit("From50000"), lit("Int")]]);
const consistent = thresholds([[lit("Over30000")], [lit("Over30000", true), lit("NotMinus40000")]]);

describe("Lean with comparisons", () => {
  it("binds quantities as integers and splits on each comparison", () => {
    const { source } = generateLean(conflicting, analyze(conflicting));
    assert.match(source, /\(«Fare» : Entity → _root_\.Int\)/);
    assert.match(source, /by_cases p\d' : \(«Fare» witness ≥ 50000\)/);
    assert.match(source, /<;> first \| omega \| simp_all$/m);
    assert.doesNotMatch(source, /Over30000/);
  });

  it("writes each entity's quantities as an integer list in a model", () => {
    const { source } = generateLean(consistent, analyze(consistent));
    assert.match(
      source,
      /def model_Fare \(t : Fin 2\) : _root_\.Int := \(\[-?\d+, -?\d+\] : List _root_\.Int\)\.getD t\.val 0/,
    );
    assert.match(source, /\(model_Fare t > 30000\)/);
    assert.doesNotMatch(source, /def model_Over30000/);
  });

  it("counts comparisons toward the case-split limit", () => {
    const many = Array.from({ length: MAX_LEAN_CASE_SPLITS + 1 }, (__, index) =>
      compared(`Q${index}`, ">", index),
    );
    const formalization = comparedFormalization(
      [],
      many,
      [
        rule(
          "r1",
          many.map((comparison) => lit(comparison.predicate)),
          "any",
          [],
        ),
      ],
      [many.map((comparison) => lit(comparison.predicate))],
    );
    const document = generateLean(formalization, analyze(formalization));
    assert.equal(document.skipped.length, 1);
  });
});

describe("Lean with comparisons passes the real checker", { skip: skipWithoutLean }, () => {
  const check = async (source: string, theorems: LeanTheorem[]) =>
    judgeLeanRun(await runLean(leanPath ?? "lean", source, undefined), theorems);

  it("for a conflict, a model, and a conflict of comparisons alone", async () => {
    const alone = comparedFormalization(
      ["Approved"],
      [over],
      [rule("r1", [lit("Approved")], "all", [lit("Over30000", true)])],
      [[lit("Approved"), lit("Over30000")]],
    );
    for (const formalization of [conflicting, consistent, alone]) {
      const document = generateLean(formalization, analyze(formalization));
      const verdict = await check(document.source, document.theorems);
      assert.equal(verdict.ok, true, `${document.source}\n${JSON.stringify(verdict)}`);
    }
  });

  it("for generated formulas with comparisons", async () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    for (const formalization of Array.from({ length: RANDOM_LEAN_CASES }, () =>
      randomComparedFormalization(random),
    )) {
      const document = generateLean(formalization, analyze(formalization));
      const verdict = await check(document.source, document.theorems);
      assert.equal(
        verdict.ok,
        true,
        `seed ${seed}\n${document.source}\n${JSON.stringify(verdict)}`,
      );
    }
  });

  it("for examples that happen, are ruled out, and are impossible", async () => {
    const comparisons = comparisonsOf(consistent);
    const formulas = [
      { premise: [lit("From50000"), lit("Int", true)], expected: [lit("Approved")] },
      { premise: [lit("Over30000", true)], expected: [lit("Approved")] },
      { premise: [lit("From50000"), lit("Over30000", true)], expected: [] },
    ];
    const checked = formulas.map((formula, index) => ({
      line: index + 1,
      formula,
      result: checkExample(consistent.rules, formula, comparisons),
    }));
    assert.deepEqual(
      checked.map((entry) => entry.result.kind),
      ["passed", "failed", "impossible"],
    );
    const document = generateExampleLean(consistent, checked);
    const verdict = await check(document.source, document.theorems);
    assert.equal(verdict.ok, true, `${document.source}\n${JSON.stringify(verdict)}`);
  });
});
