import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateLean, MAX_LEAN_CASE_SPLITS, type LeanTheorem } from "../src/core/lean.js";
import { judgeLeanRun, parseAxioms, type LeanRun } from "../src/core/leanOutput.js";
import { type Formalization } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { validateFormalization } from "../src/core/validate.js";
import { findLean, runLean } from "../src/node/lean.js";
import {
  createRandom,
  formalizationOf,
  lit,
  loadExample,
  randomFormalization,
  rule,
  seedFromEnv,
} from "./helpers.js";

const RANDOM_LEAN_CASES = 6;
// Enough rules that deciding them as one conjunction outgrows Lean's instance-search size limit.
const MANY_RULES = 80;
// Enough rules that one flat chain of conjunctions exceeds Lean's maximum recursion depth.
const DEEP_RULES = 256;
// One rule and two assumptions: an odd number of parts, so the halves differ in size.
const ODD_RULES = 1;
// As many predicates in one rule as the plain search handles.
const WIDE_RULE = 20;
// The narrowest rule of positive conditions and one conclusion whose instance search outgrows
// Lean's default size limit.
const FIRST_OVERSIZED_RULE = 64;
// Negated conditions and conclusions that fit the default limit on each side but not together.
const SPLIT_CONDITIONS = 31;
const SPLIT_CONCLUSIONS = 33;
// A rule wide enough that one flat chain of its conditions exceeds Lean's maximum recursion depth.
const DEEP_WIDE_RULE = 300;
// The same literal repeated in one assumption, as long as the clause in issue #11.
const REPEATED_LITERALS = 100;
const leanPath = findLean(undefined, process.env);
const skipWithoutLean = leanPath === null ? "lean が見つからない" : false;

const run = (stdout: string, extra: Partial<LeanRun> = {}): LeanRun => ({
  exitCode: 0,
  stdout,
  stderr: "",
  timedOut: false,
  ...extra,
});

describe("generateLean", () => {
  it("writes a conflict theorem that assumes only the conflicting rules", () => {
    const formalization = loadExample("出張規程.tadashi.json");
    const document = generateLean(formalization, analyze(formalization));
    assert.deepEqual(document.theorems, [{ name: "conflict_1", kind: "conflict" }]);
    assert.match(document.source, /\(«someDayTrip» : «DayTrip» witness\) : False := by/);
    assert.doesNotMatch(document.source, /\(«rule1» :/);
    assert.match(document.source, /#print axioms conflict_1/);
  });

  it("writes a model theorem when there is no conflict", () => {
    const formalization = loadExample("出張規程-修正版.tadashi.json");
    const document = generateLean(formalization, analyze(formalization));
    assert.deepEqual(document.theorems, [{ name: "consistent", kind: "model" }]);
    assert.match(document.source, /def model_DayTrip \(t : Fin 2\)/);
    assert.match(document.source, /\(∃ t : Fin 2, model_DayTrip t\)/);
  });

  it("skips a conflict with too many predicates to split on", () => {
    const ids = Array.from({ length: MAX_LEAN_CASE_SPLITS + 1 }, (__, index) => `P${index}`);
    const formalization = formalizationOf(ids, [
      rule(
        "r1",
        [],
        "all",
        ids.map((id) => lit(id)),
      ),
      rule("r2", [], "all", [lit("P0", true)]),
    ]);
    const document = generateLean(formalization, analyze(formalization));
    assert.equal(document.theorems.length, 0);
    assert.equal(document.skipped.length, 1);
  });

  it("raises the instance search limit to fit the widest clause, never below Lean's default", () => {
    const sizeOf = (formalization: Formalization) =>
      generateLean(formalization, analyze(formalization)).source.match(
        /^set_option synthInstance\.maxSize (\d+) in\ntheorem consistent :/m,
      )?.[1];
    assert.equal(sizeOf(loadExample("出張規程-修正版.tadashi.json")), "128");
    const repeated = formalizationOf(["A"], [], [Array(REPEATED_LITERALS).fill(lit("A"))]);
    assert.equal(sizeOf(repeated), String(3 * REPEATED_LITERALS + 3));
  });
});

describe("judgeLeanRun", () => {
  const theorems: LeanTheorem[] = [{ name: "conflict_1", kind: "conflict" }];

  it("accepts the standard axioms", () => {
    const verdict = judgeLeanRun(
      run("'conflict_1' depends on axioms: [propext, Classical.choice, Quot.sound]\n"),
      theorems,
    );
    assert.equal(verdict.ok, true);
  });

  it("accepts a theorem that depends on no axioms", () => {
    assert.equal(
      judgeLeanRun(run("'conflict_1' does not depend on any axioms\n"), theorems).ok,
      true,
    );
  });

  it("rejects sorry, errors, missing axiom lines, timeouts and a non-zero exit", () => {
    const sorry =
      "x.lean:1:8: warning: declaration uses `sorry`\n'conflict_1' depends on axioms: [sorryAx]\n";
    assert.equal(judgeLeanRun(run(sorry), theorems).ok, false);
    assert.equal(
      judgeLeanRun(run("x.lean:3:2: error: unsolved goals\n", { exitCode: 1 }), theorems).ok,
      false,
    );
    assert.equal(judgeLeanRun(run(""), theorems).ok, false);
    assert.equal(judgeLeanRun(run("", { exitCode: null, timedOut: true }), theorems).ok, false);
    assert.equal(
      judgeLeanRun(run("'conflict_1' does not depend on any axioms\n", { exitCode: 1 }), theorems)
        .ok,
      false,
    );
  });

  it("rejects sorry by the warning alone and by the axiom alone", () => {
    const warningOnly =
      "x.lean:1:8: warning: declaration uses `sorry`\n'conflict_1' depends on axioms: [propext]\n";
    const axiomOnly = "'conflict_1' depends on axioms: [propext, sorryAx]\n";
    assert.deepEqual(judgeLeanRun(run(warningOnly), theorems).problems, [
      "証明に sorry が残っています",
    ]);
    assert.equal(judgeLeanRun(run(axiomOnly), theorems).ok, false);
  });

  it("parses axiom lists", () => {
    const axioms = parseAxioms(
      "'a' depends on axioms: [propext]\n'b' does not depend on any axioms\nnoise\n",
    );
    assert.deepEqual(
      [...axioms.entries()],
      [
        ["a", ["propext"]],
        ["b", []],
      ],
    );
  });
});

describe("generated Lean passes the real checker", { skip: skipWithoutLean }, () => {
  const check = async (source: string, theorems: LeanTheorem[]) =>
    judgeLeanRun(await runLean(leanPath ?? "lean", source, undefined), theorems);

  it("for both examples", async () => {
    for (const name of ["出張規程.tadashi.json", "出張規程-修正版.tadashi.json"]) {
      const formalization = loadExample(name);
      const document = generateLean(formalization, analyze(formalization));
      const verdict = await check(document.source, document.theorems);
      assert.equal(verdict.ok, true, `${name}: ${JSON.stringify(verdict)}`);
    }
  });

  const cyclicRules = (count: number): Formalization => {
    const ids = ["A", "B", "C", "D", "E"];
    const rules = Array.from({ length: count }, (__, index) =>
      rule(`r${index}`, [lit(ids[index % ids.length])], "all", [
        lit(ids[(index + 1) % ids.length]),
      ]),
    );
    return formalizationOf(ids, rules, [[lit("A")], [lit("A", true)]]);
  };

  const assertModelPasses = async (formalization: Formalization) => {
    const document = generateLean(formalization, analyze(formalization));
    assert.deepEqual(document.theorems, [{ name: "consistent", kind: "model" }]);
    const occurrences = (quantifier: string) => document.source.split(quantifier).length - 1;
    assert.equal(occurrences("(∀ t : Fin"), formalization.rules.length);
    assert.equal(occurrences("(∃ t : Fin"), formalization.assumptions.length);
    const verdict = await check(document.source, document.theorems);
    assert.equal(verdict.ok, true, JSON.stringify(verdict));
  };

  it("for a consistent document with many rules", async () => {
    await assertModelPasses(cyclicRules(MANY_RULES));
  });

  it("for a consistent document with more rules than a flat chain can nest", async () => {
    await assertModelPasses(cyclicRules(DEEP_RULES));
  });

  it("for a consistent document with an odd number of parts", async () => {
    await assertModelPasses(cyclicRules(ODD_RULES));
  });

  it("for a consistent document with a single part to prove", async () => {
    const formalization = formalizationOf(["A"], [], [[lit("A")]]);
    const document = generateLean(formalization, analyze(formalization));
    const verdict = await check(document.source, document.theorems);
    assert.equal(verdict.ok, true, JSON.stringify(verdict));
  });

  const wideRule = (count: number): Formalization => {
    const ids = Array.from({ length: count }, (__, index) => `P${index}`);
    const conditions = ids.slice(1).map((id) => lit(id));
    return formalizationOf(
      ids,
      [rule("wide", conditions, "all", [lit("P0")])],
      [[lit("P0", true)]],
    );
  };

  it("for a consistent document with one wide rule", async () => {
    await assertModelPasses(wideRule(WIDE_RULE));
  });

  it("for a rule too wide for Lean's default instance search", async () => {
    await assertModelPasses(wideRule(FIRST_OVERSIZED_RULE));
  });

  it("for a rule wider than a flat chain can nest", async () => {
    await assertModelPasses(wideRule(DEEP_WIDE_RULE));
  });

  it("for a conclusion of alternatives wider than a flat chain can nest", async () => {
    const alternatives = [...Array(DEEP_WIDE_RULE - 1).fill(lit("B")), lit("B", true)];
    await assertModelPasses(
      formalizationOf(
        ["A", "B"],
        [rule("alternatives", Array(SPLIT_CONDITIONS).fill(lit("A", true)), "any", alternatives)],
        [[lit("A", true), lit("B", true)]],
      ),
    );
  });

  it("for an assumption that repeats one literal many times", async () => {
    await assertModelPasses(formalizationOf(["A"], [], [Array(REPEATED_LITERALS).fill(lit("A"))]));
  });

  it("for an assumption that repeats one negated literal many times", async () => {
    await assertModelPasses(
      formalizationOf(["A"], [], [Array(REPEATED_LITERALS).fill(lit("A", true))]),
    );
  });

  it("for wide conditions with an empty conclusion of either kind", async () => {
    const kinds: Array<"all" | "any"> = ["all", "any"];
    for (const kind of kinds) {
      const conditions = Array(FIRST_OVERSIZED_RULE).fill(lit("A"));
      await assertModelPasses(
        formalizationOf(["A"], [rule("wide", conditions, kind, [])], [[lit("A", true)]]),
      );
    }
  });

  it("for a rule whose width is split between conditions and conclusion", async () => {
    const kinds: Array<"all" | "any"> = ["all", "any"];
    for (const kind of kinds) {
      const conditions = Array(SPLIT_CONDITIONS).fill(lit("A", true));
      const conclusion = Array(SPLIT_CONCLUSIONS).fill(lit("B", true));
      await assertModelPasses(
        formalizationOf(
          ["A", "B"],
          [rule("split", conditions, kind, conclusion)],
          [[lit("A", true)]],
        ),
      );
    }
  });

  it("and rejects the same proof once it is replaced by sorry", async () => {
    const formalization = loadExample("出張規程.tadashi.json");
    const document = generateLean(formalization, analyze(formalization));
    const broken = document.source.replace(/ {2}by_cases[^\n]*/, "  sorry");
    assert.notEqual(broken, document.source);
    assert.equal((await check(broken, document.theorems)).ok, false);
  });

  it("for a rule that mentions no predicate at all", async () => {
    const formalization = formalizationOf(["A"], [rule("r1", [], "any", [])]);
    const document = generateLean(formalization, analyze(formalization));
    assert.equal((await check(document.source, document.theorems)).ok, true);
  });

  const seed = seedFromEnv();
  it(`for generated rule sets (seed ${seed})`, async () => {
    const random = createRandom(seed);
    const cases = Array.from({ length: RANDOM_LEAN_CASES }, () => randomFormalization(random));
    for (const formalization of cases) {
      const document = generateLean(formalization, analyze(formalization));
      const verdict = await check(document.source, document.theorems);
      assert.equal(
        verdict.ok,
        true,
        `seed ${seed}: ${JSON.stringify(formalization)}\n${document.source}\n${JSON.stringify(verdict)}`,
      );
    }
  });
});

describe("Lean keywords used as names", { skip: skipWithoutLean }, () => {
  const [first, second, third, fourth] = ["axiom", "lemma", "universe", "abbrev"];
  const RULE_NAMES = ["inductive", "mutual"];
  const ASSUMPTION_NAMES = ["opaque", "macro"];

  const keywordNames = (assumptions: ReturnType<typeof lit>[][]): Formalization => {
    const formalization = formalizationOf(
      [first, second, third, fourth],
      [
        rule(RULE_NAMES[0], [lit(first)], "all", [lit(second)]),
        rule(RULE_NAMES[1], [lit(second)], "any", [lit(third, true), lit(fourth)]),
      ],
      assumptions,
    );
    return {
      ...formalization,
      assumptions: formalization.assumptions.map((assumption, index) => ({
        ...assumption,
        id: ASSUMPTION_NAMES[index] ?? assumption.id,
      })),
    };
  };

  const assertChecks = async (formalization: Formalization, kind: LeanTheorem["kind"]) => {
    assert.deepEqual(validateFormalization(formalization), []);
    const document = generateLean(formalization, analyze(formalization));
    assert.ok(document.theorems.length > 0 && document.theorems.every((t) => t.kind === kind));
    const run = await runLean(leanPath ?? "lean", document.source, undefined);
    const verdict = judgeLeanRun(run, document.theorems);
    assert.equal(verdict.ok, true, `${document.source}\n${JSON.stringify(verdict)}`);
  };

  it("still checks a conflict", async () => {
    await assertChecks(keywordNames([[lit(first), lit(third), lit(fourth, true)]]), "conflict");
  });

  it("still checks a model", async () => {
    await assertChecks(keywordNames([[lit(first)], [lit(first, true)]]), "model");
  });
});
