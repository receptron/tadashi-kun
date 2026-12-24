import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkExample, type ExampleFormula, type ExampleResult } from "../src/core/examples.js";
import type { CheckedExample } from "../src/core/exampleEvidence.js";
import { generateExampleLean } from "../src/core/exampleLean.js";
import { MAX_LEAN_CASE_SPLITS, modelProof } from "../src/core/lean.js";
import { judgeLeanRun } from "../src/core/leanOutput.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import type { Assignment } from "../src/core/search.js";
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

const expectedTheoremCount = (example: CheckedExample): number => {
  if (example.result.kind === "impossible") return 1;
  if (example.result.kind === "passed") return 1 + example.formula.expected.length;
  return example.result.failures.length;
};

describe("generateExampleLean", () => {
  it("refuses a failed verdict that names a result the example does not have", () => {
    const [failing] = checked(TRAVEL, [FAILS]);
    const failed = failing?.result;
    assert.ok(failing !== undefined && failed?.kind === "failed");
    const foreign = failed.failures.map((failure) => ({ ...failure, expected: lit("Applied") }));
    const forge = (failures: typeof foreign) => () =>
      generateExampleLean(TRAVEL, [withResult(failing, { ...failed, failures })]);
    assert.throws(forge(foreign), /1行目の例/);
    assert.throws(forge([]), /1行目の例/);
    const withGap: typeof foreign = [];
    withGap.length = 1;
    assert.throws(forge(withGap), /1番目の例の判定の形が正しくありません/);
  });

  it("refuses evidence that leaves out a predicate the rules or the example use", () => {
    const [failing, passing] = checked(TRAVEL, [FAILS, PASSES]);
    assert.ok(failing !== undefined && passing !== undefined);
    const failed = failing.result;
    assert.ok(failed.kind === "failed");
    const failures = failed.failures.map((failure) => ({
      ...failure,
      counterexample: { DayTrip: true, Paid: true },
    }));
    assert.throws(
      () => generateExampleLean(TRAVEL, [withResult(failing, { ...failed, failures })]),
      /1行目の例: 判定の対象に Applied の値がありません/,
    );
    const partial = withResult(passing, { kind: "passed", witness: { DayTrip: true } });
    assert.throws(() => generateExampleLean(TRAVEL, [partial]), /Applied・Paid/);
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

describe("generateExampleLean takes evidence only as given", () => {
  it("refuses a value inherited rather than the entity's own", () => {
    const [passing] = checked(TRAVEL, [PASSES]);
    assert.ok(passing !== undefined);
    const witness: Assignment = { DayTrip: true, Paid: false };
    Reflect.setPrototypeOf(witness, { Applied: false });
    const forged = withResult(passing, { kind: "passed", witness });
    assert.throws(() => generateExampleLean(TRAVEL, [forged]), /Applied の値がありません/);
  });

  it("refuses a value that is not true or false", () => {
    const [passing] = checked(TRAVEL, [PASSES]);
    assert.ok(passing !== undefined);
    const witness: Assignment = { DayTrip: true, Paid: false };
    Object.defineProperty(witness, "Applied", { value: 0, enumerable: true });
    const forged = withResult(passing, { kind: "passed", witness });
    assert.throws(
      () => generateExampleLean(TRAVEL, [forged]),
      /1番目の例の判定の形が正しくありません/,
    );
  });

  it("reads each value of the evidence once", () => {
    const [failing] = checked(TRAVEL, [FAILS]);
    assert.ok(failing !== undefined && failing.result.kind === "failed");
    const reads = { expected: 0, applied: 0 };
    const counterexample: Assignment = { DayTrip: true, Paid: true };
    Object.defineProperty(counterexample, "Applied", {
      enumerable: true,
      get: () => {
        reads.applied += 1;
        return true;
      },
    });
    const failure = {
      get expected() {
        reads.expected += 1;
        return lit("Paid", true);
      },
      counterexample,
    };
    generateExampleLean(TRAVEL, [withResult(failing, { ...failing.result, failures: [failure] })]);
    assert.deepEqual(reads, { expected: 1, applied: 1 });
  });

  it("reads each literal of the example once", () => {
    const reads = { count: 0 };
    const dayTrip = {
      get predicate() {
        reads.count += 1;
        return "DayTrip";
      },
      negated: false,
    };
    const formula = { premise: [dayTrip, lit("Applied", true)], expected: [lit("Paid", true)] };
    const [judged] = checked(TRAVEL, [PASSES]);
    assert.ok(judged !== undefined);
    generateExampleLean(TRAVEL, [{ ...judged, formula }]);
    assert.equal(reads.count, 1);
  });
});

describe("generateExampleLean sees the verdict as one plain copy", () => {
  it("reads which kind of verdict it is once", () => {
    const [judged] = checked(TRAVEL, [PASSES]);
    assert.ok(judged !== undefined && judged.result.kind === "passed");
    const reads = { count: 0 };
    const result = {
      get kind(): "failed" {
        reads.count += 1;
        return "failed";
      },
      witness: judged.result.witness,
      failures: [],
    };
    assert.throws(() => generateExampleLean(TRAVEL, [{ ...judged, result }]), /1行目の例/);
    assert.equal(reads.count, 1);
  });

  it("gives one shared counterexample the same values in every claim", () => {
    const formula = { premise: [lit("DayTrip")], expected: [lit("Paid", true), lit("Applied")] };
    const [judged] = checked(TRAVEL, [formula]);
    assert.ok(judged !== undefined && judged.result.kind === "failed");
    const reads = { count: 0 };
    const shared: Assignment = { DayTrip: true, Applied: true };
    Object.defineProperty(shared, "Paid", {
      enumerable: true,
      get: () => {
        reads.count += 1;
        return reads.count === 1;
      },
    });
    const failures = judged.result.failures.map((failure) => ({
      ...failure,
      counterexample: shared,
    }));
    const document = generateExampleLean(TRAVEL, [
      withResult(judged, { ...judged.result, failures }),
    ]);
    assert.equal(reads.count, 1);
    assert.equal(
      document.source.match(/def model_Paid \(t : Fin 1\) : Prop := t\.val ∈ \(\[0\]/g)?.length,
      2,
    );
  });

  it("refuses a list that carries its own functions", () => {
    const [passing] = checked(TRAVEL, [PASSES]);
    assert.ok(passing !== undefined);
    const expected = [lit("Paid", true)];
    Object.defineProperty(expected, "map", { value: () => [], enumerable: true });
    const forged = { ...passing, formula: { ...passing.formula, expected } };
    assert.throws(() => generateExampleLean(TRAVEL, [forged]), /規則と例の判定を写せません/);
  });
});

const WIDE_PREDICATES = 220;

// Contradicts at once, but finding the rules that matter would need more searches than allowed.
const wideImpossible = (): { formalization: Formalization; formula: ExampleFormula } => {
  const as = Array.from({ length: WIDE_PREDICATES }, (__, index) => `A${index}`);
  const bs = Array.from({ length: WIDE_PREDICATES }, (__, index) => `B${index}`);
  const formalization = formalizationOf(
    [...as, ...bs],
    [
      rule("r1", [lit("A0")], "all", [lit("A1", true)]),
      rule(
        "r2",
        as.map((id) => lit(id)),
        "all",
        bs.map((id) => lit(id)),
      ),
    ],
  );
  return { formalization, formula: { premise: as.map((id) => lit(id)), expected: [] } };
};

describe("generateExampleLean before it searches", () => {
  it("skips a situation too wide to split on without searching for the rules that matter", () => {
    const { formalization, formula } = wideImpossible();
    const examples = checked(formalization, [formula]);
    assert.equal(examples[0]?.result.kind, "impossible");
    const document = generateExampleLean(formalization, examples);
    assert.deepEqual(document.theorems, []);
    assert.equal(document.skipped[0]?.line, 1);
  });

  it("refuses an example that names an undeclared predicate", () => {
    const formalization = formalizationOf(["A"], []);
    const example: CheckedExample = {
      line: 4,
      formula: { premise: [lit("B")], expected: [lit("B")] },
      result: { kind: "passed", witness: { B: true } },
    };
    assert.throws(
      () => generateExampleLean(formalization, [example]),
      /4行目の例: 述語 B が predicates にありません/,
    );
  });
});

describe("generateExampleLean copies the rules with the verdicts", () => {
  it("reads a literal shared by a rule and an example once", () => {
    const reads = { count: 0 };
    const shared = {
      predicate: "A",
      get negated() {
        reads.count += 1;
        return reads.count > 1;
      },
    };
    const formalization = formalizationOf(["A"], [rule("r1", [], "all", [shared])]);
    const example: CheckedExample = {
      line: 1,
      formula: { premise: [], expected: [shared] },
      result: {
        kind: "failed",
        witness: { A: true },
        failures: [{ expected: shared, counterexample: { A: false } }],
      },
    };
    const document = generateExampleLean(formalization, [example]);
    assert.equal(reads.count, 1);
    assert.match(document.source, /\(∀ t : Fin 1, model_A t\)/);
  });
});

describe("generateExampleLean theorem list", () => {
  it("writes a theorem for every result and every counterexample", () => {
    const formulas: ExampleFormula[] = [
      { premise: [lit("Applied")], expected: [lit("Paid"), lit("Applied")] },
      { premise: [lit("DayTrip")], expected: [lit("Paid", true), lit("Applied"), lit("Paid")] },
    ];
    const examples = checked(TRAVEL, formulas);
    const document = generateExampleLean(TRAVEL, examples);
    assert.deepEqual(
      document.theorems.map((theorem) => theorem.name),
      [
        "example_line1_happens.holds",
        "example_line1_result_1",
        "example_line1_result_2",
        "example_line2_counter_1.holds",
        "example_line2_counter_2.holds",
        "example_line2_counter_3.holds",
      ],
    );
  });

  it("shows a passed example can happen and rules out each result's opposite", () => {
    const document = generateExampleLean(TRAVEL, checked(TRAVEL, [PASSES]));
    assert.deepEqual(document.theorems, [
      { name: "example_line1_happens.holds", kind: "model" },
      { name: "example_line1_result_1", kind: "refutation" },
    ]);
    assert.match(document.source, /\(«r1» : ∀ t : Entity,/);
    assert.doesNotMatch(document.source, /\(«r2» : ∀ t : Entity,/);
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

const ANY_RULE = formalizationOf(
  ["Member", "Student", "Discount"],
  [rule("r1", [lit("Member")], "any", [lit("Student"), lit("Discount")])],
);

// Names Lean code might make up for itself; each must stay a predicate or a rule.
const CLASHING = formalizationOf(
  ["situation", "p0", "h_r1", "A"],
  [
    rule("r1", [lit("A"), lit("situation")], "all", [lit("p0")]),
    rule("h_r2", [lit("p0")], "all", [lit("h_r1")]),
  ],
);

describe("generateExampleLean checked by Lean", { skip: skipWithoutLean }, () => {
  it("passes Lean for an example that leans on an any rule", async () => {
    const formula = {
      premise: [lit("Member"), lit("Student", true)],
      expected: [lit("Discount")],
    };
    const examples = checked(ANY_RULE, [formula]);
    assert.equal(examples[0]?.result.kind, "passed");
    assert.equal(await leanAccepts(ANY_RULE, examples), true);
  });

  it("passes Lean when predicates and rules are named like the names it makes up", async () => {
    const formulas: ExampleFormula[] = [
      { premise: [lit("A"), lit("situation")], expected: [lit("h_r1")] },
      { premise: [lit("p0"), lit("h_r1", true)], expected: [lit("A")] },
      { premise: [lit("A")], expected: [lit("p0")] },
    ];
    const examples = checked(CLASHING, formulas);
    assert.deepEqual(
      examples.map((example) => example.result.kind),
      ["passed", "impossible", "failed"],
    );
    assert.equal(await leanAccepts(CLASHING, examples), true);
  });

  it("proves a model with no rules and no situations", async () => {
    const empty = formalizationOf(["A"], []);
    const source = [...modelProof(empty, [{}], [], "holds"), "#print axioms holds", ""].join("\n");
    const run = await runLean(leanPath ?? "lean", source, undefined);
    assert.equal(judgeLeanRun(run, [{ name: "holds", kind: "model" }]).ok, true);
  });
});

describe(
  "generateExampleLean refused by Lean when a verdict is forged",
  { skip: skipWithoutLean },
  () => {
    it("fails Lean when a counterexample agrees with the expected result", async () => {
      const [failing] = checked(TRAVEL, [FAILS]);
      assert.ok(failing !== undefined && failing.result.kind === "failed");
      const agreeing = { DayTrip: true, Applied: false, Paid: false };
      const failures = failing.result.failures.map((failure) => ({
        ...failure,
        counterexample: agreeing,
      }));
      const forged = withResult(failing, { ...failing.result, failures });
      assert.equal(await leanAccepts(TRAVEL, [forged]), false);
    });

    it("fails Lean when a passed example's witness is outside the situation", async () => {
      const [passing] = checked(TRAVEL, [PASSES]);
      assert.ok(passing !== undefined && passing.result.kind === "passed");
      const outside = { DayTrip: false, Applied: false, Paid: false };
      assert.equal(
        await leanAccepts(TRAVEL, [withResult(passing, { kind: "passed", witness: outside })]),
        false,
      );
    });
  },
);

describe(
  "generateExampleLean refused by Lean when one of several claims is forged",
  { skip: skipWithoutLean },
  () => {
    it("fails Lean when only the second result of a passed example does not follow", async () => {
      const formula = { premise: PASSES.premise, expected: [lit("Paid", true), lit("Applied")] };
      const [judged] = checked(TRAVEL, [formula]);
      assert.ok(judged !== undefined && judged.result.kind === "failed");
      const forged = withResult(judged, { kind: "passed", witness: judged.result.witness });
      assert.equal(await leanAccepts(TRAVEL, [forged]), false);
    });

    it("fails Lean when a result changes after it was checked", async () => {
      const formula = { premise: [lit("DayTrip")], expected: [lit("DayTrip")] };
      const [judged] = checked(TRAVEL, [formula]);
      assert.ok(judged !== undefined && judged.result.kind === "passed");
      const reads = { predicate: 0, negated: 0 };
      const changing = {
        get predicate() {
          reads.predicate += 1;
          return reads.predicate === 1 ? "DayTrip" : "Paid";
        },
        get negated() {
          reads.negated += 1;
          return reads.negated !== 1;
        },
      };
      const failure = {
        expected: changing,
        counterexample: { DayTrip: true, Applied: true, Paid: true },
      };
      const forged = withResult(judged, {
        kind: "failed",
        witness: judged.result.witness,
        failures: [failure],
      });
      assert.equal(await leanAccepts(TRAVEL, [forged]), false);
    });

    it("fails Lean when only the second counterexample is wrong", async () => {
      const formula = { premise: [lit("DayTrip")], expected: [lit("Paid", true), lit("Applied")] };
      const [judged] = checked(TRAVEL, [formula]);
      assert.ok(judged !== undefined && judged.result.kind === "failed");
      assert.equal(judged.result.failures.length, 2);
      const agreesWithApplied = { DayTrip: true, Applied: true, Paid: true };
      const failures = judged.result.failures.map((failure, index) =>
        index === 1 ? { ...failure, counterexample: agreesWithApplied } : failure,
      );
      assert.equal(await leanAccepts(TRAVEL, [judged]), true);
      const forged = withResult(judged, { ...judged.result, failures });
      assert.equal(await leanAccepts(TRAVEL, [forged]), false);
    });
  },
);

describe(
  "generateExampleLean refused by Lean when an any rule is broken",
  { skip: skipWithoutLean },
  () => {
    it("fails Lean when a counterexample breaks only an any rule", async () => {
      const formula = { premise: [lit("Member")], expected: [lit("Student")] };
      const [judged] = checked(ANY_RULE, [formula]);
      assert.ok(judged !== undefined && judged.result.kind === "failed");
      const breaksAny = { Member: true, Student: false, Discount: false };
      const failures = judged.result.failures.map((failure) => ({
        ...failure,
        counterexample: breaksAny,
      }));
      assert.equal(await leanAccepts(ANY_RULE, [judged]), true);
      const forged = withResult(judged, { ...judged.result, failures });
      assert.equal(await leanAccepts(ANY_RULE, [forged]), false);
    });

    it("fails Lean when a passed example leans on only one side of an any rule", async () => {
      const formula = { premise: [lit("Member")], expected: [lit("Student")] };
      const [judged] = checked(ANY_RULE, [formula]);
      assert.ok(judged !== undefined && judged.result.kind === "failed");
      const both = { Member: true, Student: true, Discount: true };
      const forged = withResult(judged, { kind: "passed", witness: both });
      assert.equal(await leanAccepts(ANY_RULE, [forged]), false);
    });
  },
);

describe("generateExampleLean on examples it judged itself", { skip: skipWithoutLean }, () => {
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
    cases.forEach(({ formalization, examples }) => {
      const document = generateExampleLean(formalization, examples);
      const expected = examples.reduce((sum, example) => sum + expectedTheoremCount(example), 0);
      assert.equal(document.theorems.length, expected, `seed ${seed}`);
      assert.deepEqual(document.skipped, [], `seed ${seed}`);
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
});

describe(
  "generateExampleLean refused by Lean when the evidence is forged",
  { skip: skipWithoutLean },
  () => {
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
      const outside = { DayTrip: false, Applied: false, Paid: true };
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
      const brokenEntity = { DayTrip: true, Applied: false, Paid: true };
      const failures = failing.result.failures.map((failure) => ({
        ...failure,
        counterexample: brokenEntity,
      }));
      const forged = withResult(failing, { ...failing.result, failures });
      assert.equal(await leanAccepts(TRAVEL, [forged]), false);
    });
  },
);
