import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeAnalysis, describeFormalization } from "../src/core/explain.js";
import { generateLean } from "../src/core/lean.js";
import { formalizationSchema, type Formalization } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { validateFormalization } from "../src/core/validate.js";
import { createRandom, randomFormalization, seedFromEnv } from "./helpers.js";

const GENERATED_CASES = 300;

const variant = (random: () => number, formalization: Formalization): Formalization => {
  const roll = random();
  if (roll < 0.2) return { ...formalization, assumptions: [] };
  if (roll < 0.3) return { ...formalization, rules: [] };
  return formalization;
};

const eachGenerated = (check: (formalization: Formalization, where: string) => void) => {
  const seed = seedFromEnv();
  console.log(`TADASHI_TEST_SEED=${seed}`);
  const random = createRandom(seed);
  Array.from({ length: GENERATED_CASES }, () =>
    variant(random, randomFormalization(random)),
  ).forEach((formalization) =>
    check(formalization, `seed ${seed}: ${JSON.stringify(formalization)}`),
  );
};

const everything = (formalization: Formalization) => {
  const analysis = analyze(formalization);
  return {
    analysis,
    lean: generateLean(formalization, analysis),
    rules: describeFormalization(formalization),
    result: describeAnalysis(formalization, analysis),
    problems: validateFormalization(formalization),
  };
};

// Without a comparison the quantity machinery must stay idle: a formula saved before quantities
// existed reads, solves, proves and explains exactly as it did.
describe("formalizations without comparisons are untouched by quantities", () => {
  it("save back to the same text", () => {
    eachGenerated((formalization, where) => {
      const text = JSON.stringify(formalization);
      assert.equal(JSON.stringify(formalizationSchema.parse(JSON.parse(text))), text, where);
    });
  });

  it("produce Lean with no integers, omega, grind or recursion option", () => {
    eachGenerated((formalization, where) => {
      const { source } = generateLean(formalization, analyze(formalization));
      assert.doesNotMatch(source, /_root_\.Int|omega|grind|maxRecDepth/, where);
    });
  });

  it("give the same results when a quantity is declared but compared by nothing", () => {
    eachGenerated((formalization, where) => {
      const declared = {
        ...formalization,
        quantities: [{ id: "Unused", label: "使わない量", unit: "円" }],
      };
      assert.deepEqual(everything(declared), everything(formalization), where);
    });
  });
});
