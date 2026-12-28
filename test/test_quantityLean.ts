import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cachedFormula, rememberTranslations } from "../src/core/exampleCache.js";
import { generateExampleLean } from "../src/core/exampleLean.js";
import { checkExample } from "../src/core/examples.js";
import { generateLean, MAX_LEAN_CASE_SPLITS, type LeanTheorem } from "../src/core/lean.js";
import { judgeLeanRun } from "../src/core/leanOutput.js";
import { comparisonsOf } from "../src/core/quantities.js";
import type { QuantityComparison } from "../src/core/quantityIntervals.js";
import type { Formalization } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { runExamples } from "../src/node/exampleCheck.js";
import type { ExampleDeps } from "../src/node/exampleStep.js";
import { findLean, runLean } from "../src/node/lean.js";
import { createRandom, lit, rule, seedFromEnv } from "./helpers.js";
import { fakeIo } from "./pipelineFakes.js";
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

const WIDE = 40;

// Each ¬(x ≠ c) is a double negation, the widest literal Lean has to decide in a model.
const negatedOnManyQuantities = (): Formalization => {
  const wide = Array.from({ length: WIDE }, (__, index) =>
    compared(`N${index}`, "!=", -1, `F${index}`),
  );
  return comparedFormalization([], wide, [], [wide.map((c) => lit(c.predicate, true))]);
};

const negatedOnOneQuantity = (): Formalization => {
  const wide = Array.from({ length: WIDE }, (__, index) => compared(`N${index}`, "!=", index));
  const conditions = wide.map((comparison) => lit(comparison.predicate, true));
  return comparedFormalization([], wide, [rule("r1", conditions, "all", [lit("N0")])]);
};

// Xᵢ ≠ i on separate quantities, each implying the next: the splits alone outrun Lean's heartbeats.
const inequalityChain = (length: number): Formalization => {
  const links = Array.from({ length }, (__, index) =>
    compared(`Q${index}`, "!=", index, `X${index}`),
  );
  const rules = links
    .slice(1)
    .map((next, index) => rule(`r${index}`, [lit(`Q${index}`)], "all", [lit(next.predicate)]));
  return comparedFormalization([], links, rules, [[lit("Q0"), lit(`Q${length - 1}`, true)]]);
};
const CHAIN_LENGTHS = [10, 12];

const conflicting = thresholds([[lit("From50000"), lit("Int")]]);
const consistent = thresholds([[lit("Over30000")], [lit("Over30000", true), lit("NotMinus40000")]]);

describe("Lean with comparisons", () => {
  it("binds quantities as integers and splits on each comparison", () => {
    const { source } = generateLean(conflicting, analyze(conflicting));
    assert.match(source, /\(«Fare» : Entity → _root_\.Int\)/);
    assert.match(source, /by_cases p\d' : \(«Fare» witness ≥ 50000\)/);
    assert.match(
      source,
      /^ {2}first\n {2}\| grind \(splits := \d+\)\n {2}\| \(by_cases .* <;> first \| omega \| simp_all\)$/m,
    );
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

const over5 = compared("Over5", ">", 5);
const atMost5 = compared("AtMost5", "<=", 5);
const withUnrelated = comparedFormalization(
  ["A", "B"],
  [over5, atMost5],
  [rule("unrelated", [lit("A")], "all", [lit("B")])],
);
const impossible = { premise: [lit("Over5"), lit("AtMost5")], expected: [lit("B")] };

describe("examples with comparisons", () => {
  it("proves an impossible scene from the comparisons alone, naming no unrelated rule", () => {
    const result = checkExample(withUnrelated.rules, impossible, comparisonsOf(withUnrelated));
    const document = generateExampleLean(withUnrelated, [{ line: 1, formula: impossible, result }]);
    assert.equal(result.kind, "impossible");
    assert.doesNotMatch(document.source, /«unrelated»/);
  });

  it("judges a saved translation with comparisons when the check runs", async () => {
    const source = { line: 1, premise: "5 を超え、5 以下", expected: ["B"] };
    const cache = rememberTranslations(undefined, withUnrelated, [{ source, formula: impossible }]);
    const deps: ExampleDeps = {
      io: fakeIo(),
      offline: true,
      getGenerator: () => {
        throw new Error("覚えた式だけで確かめるはずです");
      },
      confirmSend: async () => false,
      fileLabel: "例.txt",
    };
    const outcome = await runExamples(withUnrelated, cache, { sources: [source], deps });
    assert.equal(outcome.kind, "completed");
    assert.deepEqual(
      outcome.kind === "completed" ? outcome.checked.map((line) => line.result.kind) : [],
      ["impossible"],
    );
  });
});

describe("remembered example translations and comparisons", () => {
  it("forgets a saved translation once a threshold or a unit changes under the same label", () => {
    const source = { line: 1, premise: "5 を超え、5 以下", expected: ["B"] };
    const cache = rememberTranslations(undefined, withUnrelated, [{ source, formula: impossible }]);
    const moved = {
      ...withUnrelated,
      predicates: withUnrelated.predicates.map((predicate) =>
        predicate.comparison === undefined
          ? predicate
          : { ...predicate, comparison: { ...predicate.comparison, value: 6 } },
      ),
    };
    const otherUnit = {
      ...withUnrelated,
      quantities: (withUnrelated.quantities ?? []).map((q) => ({ ...q, unit: "万円" })),
    };
    assert.deepEqual(cachedFormula(cache, withUnrelated, source), impossible);
    assert.equal(cachedFormula(cache, moved, source), null);
    assert.equal(cachedFormula(cache, otherUnit, source), null);
  });

  it("forgets a saved translation when any one part of a comparison changes", () => {
    const source = { line: 1, premise: "5 を超え、5 以下", expected: ["B"] };
    const twoNames = {
      ...withUnrelated,
      quantities: [
        { id: "Fare", label: "交通費", unit: "円" },
        { id: "Cost", label: "交通費", unit: "円" },
      ],
    };
    const cache = rememberTranslations(undefined, twoNames, [{ source, formula: impossible }]);
    const changed = (change: Partial<QuantityComparison>) => ({
      ...twoNames,
      predicates: twoNames.predicates.map((predicate) =>
        predicate.id === "Over5" && predicate.comparison !== undefined
          ? { ...predicate, comparison: { ...predicate.comparison, ...change } }
          : predicate,
      ),
    });
    const relabeled = {
      ...twoNames,
      quantities: twoNames.quantities.map((q) => (q.id === "Fare" ? { ...q, label: "宿泊費" } : q)),
    };
    assert.deepEqual(cachedFormula(cache, twoNames, source), impossible);
    assert.equal(cachedFormula(cache, changed({ operator: ">=" }), source), null);
    assert.equal(cachedFormula(cache, changed({ quantity: "Cost" }), source), null);
    assert.equal(cachedFormula(cache, relabeled, source), null);
  });
});

const check = async (source: string, theorems: LeanTheorem[]) =>
  judgeLeanRun(await runLean(leanPath ?? "lean", source, undefined), theorems);

// One Lean at a time: the checks are heavy and the machine running the suite is shared.
const checkEach = (formalizations: Formalization[], context: string): Promise<void> =>
  formalizations.reduce<Promise<void>>(async (previous, formalization) => {
    await previous;
    const document = generateLean(formalization, analyze(formalization));
    const verdict = await check(document.source, document.theorems);
    assert.equal(verdict.ok, true, `${context}${document.source}\n${JSON.stringify(verdict)}`);
  }, Promise.resolve());

describe("Lean with comparisons passes the real checker", { skip: skipWithoutLean }, () => {
  it("for a conflict, a model, and a conflict of comparisons alone", async () => {
    const alone = comparedFormalization(
      ["Approved"],
      [over],
      [rule("r1", [lit("Approved")], "all", [lit("Over30000", true)])],
      [[lit("Approved"), lit("Over30000")]],
    );
    await checkEach([conflicting, consistent, alone], "");
  });

  it("falls back to the exhaustive splits when grind gives up", async () => {
    const document = generateLean(conflicting, analyze(conflicting));
    const grindFails = document.source.replace(/\| grind \(splits := \d+\)/g, "| fail");
    assert.notEqual(grindFails, document.source);
    const verdict = await check(grindFails, document.theorems);
    assert.equal(verdict.ok, true, `${grindFails}\n${JSON.stringify(verdict)}`);
  });

  it("for conflicts along long chains of inequalities", async () => {
    const chains = CHAIN_LENGTHS.map(inequalityChain);
    chains.forEach((chain) => assert.equal(analyze(chain).conflicts.length, 1));
    await checkEach(chains, "");
  });

  it("for models with many negated inequalities", async () => {
    await checkEach([negatedOnManyQuantities(), negatedOnOneQuantity()], "");
  });

  it("for generated formulas with comparisons", async () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    const generated = Array.from({ length: RANDOM_LEAN_CASES }, () =>
      randomComparedFormalization(random),
    );
    await checkEach(generated, `seed ${seed}\n`);
  });
});

describe("example Lean with comparisons passes the real checker", { skip: skipWithoutLean }, () => {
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

const distinctEqualities = (entities: number): Formalization => {
  const equalities = Array.from({ length: entities }, (__, index) =>
    compared(`E${index}`, "=", index),
  );
  return comparedFormalization(
    [],
    equalities,
    [],
    equalities.map((equality) => [lit(equality.predicate)]),
  );
};
const MANY_ENTITIES = [120, 150];

describe("Lean models with many entities and quantities", { skip: skipWithoutLean }, () => {
  it("allow the recursion their integer lists need", async () => {
    const models = MANY_ENTITIES.map(distinctEqualities);
    models.forEach((model, index) =>
      assert.equal(analyze(model).model?.length, MANY_ENTITIES[index]),
    );
    await checkEach(models, "");
  });
});

describe("Lean text for comparisons", () => {
  it("writes each operator with its Lean sign", () => {
    const signs = (["<", "<=", ">", ">=", "=", "!="] as const).map((operator) => {
      const formalization = comparedFormalization(
        [],
        [compared("Q", operator, 5)],
        [rule("r1", [lit("Q")], "all", [])],
      );
      const { source } = generateLean(formalization, analyze(formalization));
      return /model_Fare t (\S+) 5\)/.exec(source)?.[1];
    });
    assert.deepEqual(signs, ["<", "≤", ">", "≥", "=", "≠"]);
  });

  it("refuses a supplied model whose comparisons no value meets", () => {
    const formalization = comparedFormalization(
      [],
      [compared("Over5", ">", 5), compared("AtMost5", "<=", 5)],
      [],
    );
    const analysis = {
      ...analyze(formalization),
      model: [{ Over5: true, AtMost5: true }],
    };
    assert.throws(
      () => generateLean(formalization, analysis),
      /モデルの比較の述語に合う量の値がありません/,
    );
  });
});
