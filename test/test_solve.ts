import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Assumption, Formalization, Rule } from "../src/core/schema.js";
import {
  analyze,
  findWitness,
  literalHolds,
  MAX_SEARCH_STEPS,
  minimizeConflict,
  stepLimit,
  ruleHolds,
} from "../src/core/solve.js";
import type { Assignment } from "../src/core/search.js";
import {
  createRandom,
  formalizationOf,
  lit,
  loadExample,
  randomFormalization,
  rule,
  seedFromEnv,
} from "./helpers.js";

const RANDOM_CASES = 400;
const WIDE_PREDICATES = 1000;
const ENUMERABLE = 20;
// Large enough that multiplying out the repeats on either side alone would exceed the size limit.
const REPEATS = 1_000_001;

const everyAssignment = (predicateIds: string[]): Assignment[] =>
  Array.from({ length: 2 ** predicateIds.length }, (__, mask) =>
    Object.fromEntries(predicateIds.map((id, bit) => [id, (mask & (1 << bit)) !== 0])),
  );

const satisfiableByEnumeration = (
  formalization: Formalization,
  rules: Rule[],
  assumption: Assumption,
): boolean =>
  everyAssignment(formalization.predicates.map((predicate) => predicate.id)).some(
    (assignment) =>
      assumption.literals.every((literal) => literalHolds(literal, assignment)) &&
      rules.every((candidate) => ruleHolds(candidate, assignment)),
  );

// The order findWitness promises: used predicates sorted by name, each tried false before true.
const firstByEnumeration = (rules: Rule[], assumption: Assumption): Assignment | null => {
  const literals = [
    ...rules.flatMap((r) => [...r.when, ...r.then.literals]),
    ...assumption.literals,
  ];
  const ids = [...new Set(literals.map((literal) => literal.predicate))].sort();
  const ordered = Array.from({ length: 2 ** ids.length }, (__, rank) =>
    Object.fromEntries(
      ids.map((id, position) => [id, ((rank >> (ids.length - 1 - position)) & 1) === 1]),
    ),
  );
  return (
    ordered.find(
      (assignment) =>
        assumption.literals.every((literal) => literalHolds(literal, assignment)) &&
        rules.every((candidate) => ruleHolds(candidate, assignment)),
    ) ?? null
  );
};

describe("analyze on the examples", () => {
  it("finds the conflict among articles 2, 3, 4 and 5 and leaves article 1 out", () => {
    const analysis = analyze(loadExample("出張規程.tadashi.json"));
    assert.equal(analysis.conflicts.length, 1);
    assert.equal(analysis.conflicts[0].assumption.id, "someDayTrip");
    assert.deepEqual(analysis.conflicts[0].ruleIds, ["rule2", "rule3", "rule4", "rule5"]);
    assert.equal(analysis.model, null);
  });

  it("finds a model for the fixed rules, with one entity per assumption", () => {
    const formalization = loadExample("出張規程-修正版.tadashi.json");
    const analysis = analyze(formalization);
    assert.deepEqual(analysis.conflicts, []);
    assert.equal(analysis.model?.length, 2);
    analysis.model?.forEach((assignment, index) => {
      assert.ok(formalization.rules.every((candidate) => ruleHolds(candidate, assignment)));
      assert.ok(
        formalization.assumptions[index].literals.every((literal) =>
          literalHolds(literal, assignment),
        ),
      );
    });
  });
});

describe("rule semantics", () => {
  it("treats an empty `when` as always applying and an empty `any` as forbidding", () => {
    assert.equal(ruleHolds(rule("r", [], "any", []), {}), false);
    assert.equal(ruleHolds(rule("r", [], "all", []), {}), true);
    assert.equal(ruleHolds(rule("r", [lit("A")], "any", []), { A: false }), true);
  });

  it("reads `any` as a disjunction and `all` as a conjunction", () => {
    const either = rule("r", [], "any", [lit("A"), lit("B")]);
    const both = rule("r", [], "all", [lit("A"), lit("B")]);
    assert.equal(ruleHolds(either, { A: false, B: true }), true);
    assert.equal(ruleHolds(both, { A: false, B: true }), false);
  });
});

describe("edge cases", () => {
  it("uses the default assumption when none is given", () => {
    const analysis = analyze(
      formalizationOf(
        ["A"],
        [rule("r1", [], "all", [lit("A")]), rule("r2", [], "all", [lit("A", true)])],
      ),
    );
    assert.equal(analysis.assumptions[0].id, "someEntity");
    assert.deepEqual(analysis.conflicts[0].ruleIds, ["r1", "r2"]);
  });

  it("reports a model when there are no rules at all", () => {
    const analysis = analyze(formalizationOf(["A"], []));
    assert.deepEqual(analysis.conflicts, []);
    assert.deepEqual(analysis.model, [{ A: false }]);
  });

  it("handles far more predicates than plain enumeration could", () => {
    const ids = Array.from(
      { length: WIDE_PREDICATES },
      (__, index) => `P${String(index).padStart(4, "0")}`,
    );
    const chain = ids
      .slice(1)
      .map((id, index) => rule(`r${index}`, [lit(ids[index])], "all", [lit(id)]));
    const start = { id: "a", description: "", literals: [lit(ids[0])] };
    const witness = findWitness(chain, start);
    assert.ok(witness !== null);
    assert.ok(ids.every((id) => witness[id]));
    const closing = rule("close", [lit(ids[ids.length - 1])], "all", [lit(ids[0], true)]);
    assert.equal(findWitness([...chain, closing], start), null);
  });

  it("answers inputs plain enumeration answered, even ones the search finds hard", () => {
    const free = Array.from({ length: ENUMERABLE - 2 }, (__, index) => lit(`A${index + 10}`));
    const freeRule = rule("free", free, "all", []);
    const none = { id: "a", description: "", literals: [] };
    const repeated = [
      rule("x", [], "any", [lit("A00"), lit("Z"), lit("Z")]),
      rule("y", [], "any", [lit("A00"), lit("Z", true), lit("Z", true)]),
    ];
    const witness = findWitness([freeRule, ...repeated], none);
    assert.ok(witness !== null);
    assert.deepEqual(
      Object.keys(witness).filter((id) => witness[id]),
      ["A00"],
    );
    const signs = [false, true].flatMap((y) => [false, true].map((z) => [y, z]));
    const allSigns = signs.map(([y, z], index) =>
      rule(`c${index}`, [], "any", [lit("Y", y), lit("Z", z)]),
    );
    assert.equal(findWitness([freeRule, ...allSigns], none), null);
  });

  it("collapses repeated literals instead of multiplying them out", () => {
    const wide = rule("r", Array(REPEATS).fill(lit("A")), "all", Array(REPEATS).fill(lit("B")));
    assert.deepEqual(findWitness([wide], { id: "a", description: "", literals: [] }), {
      A: false,
      B: false,
    });
  });

  it("reads only predicates a rule set names, never inherited object properties", () => {
    const opposite = [rule("r", [], "all", [lit("constructor")])];
    const denied = { id: "a", description: "", literals: [lit("constructor", true)] };
    assert.equal(findWitness(opposite, denied), null);
    const model = analyze(formalizationOf(["constructor", "toString"], [], [])).model;
    assert.deepEqual(model, [{ constructor: false, toString: false }]);
    const inherited: Assignment = Object.create({ X: true, Y: false });
    assert.equal(literalHolds(lit("X"), inherited), false);
    assert.equal(literalHolds(lit("Y", true), inherited), false);
  });

  it("never limits the steps for as many predicates as plain enumeration handled", () => {
    const ids = (count: number) => Array.from({ length: count }, (__, index) => `P${index}`);
    assert.equal(stepLimit(ids(ENUMERABLE)), Infinity);
    assert.equal(stepLimit(ids(ENUMERABLE + 1)), MAX_SEARCH_STEPS);
  });

  it("stops with a plain message past the predicates it can search", () => {
    const ids = Array.from({ length: WIDE_PREDICATES + 1 }, (__, index) => lit(`P${index}`));
    assert.throws(
      () => findWitness([rule("r", ids, "all", [])], { id: "a", description: "", literals: [] }),
      /扱える上限/,
    );
  });
});

describe("generated rule sets", () => {
  const seed = seedFromEnv();
  it(`agree with plain enumeration and return minimal conflicts (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: RANDOM_CASES }, () => randomFormalization(random)).forEach(
      (formalization, caseIndex) => {
        const analysis = analyze(formalization);
        const context = `seed ${seed}, case ${caseIndex}: ${JSON.stringify(formalization)}`;
        analysis.assumptions.forEach((assumption) => {
          const expected = satisfiableByEnumeration(formalization, formalization.rules, assumption);
          const conflict = analysis.conflicts.find(
            (candidate) => candidate.assumption.id === assumption.id,
          );
          assert.equal(conflict === undefined, expected, context);
          if (conflict === undefined) return;
          const core = formalization.rules.filter((candidate) =>
            conflict.ruleIds.includes(candidate.id),
          );
          assert.equal(satisfiableByEnumeration(formalization, core, assumption), false, context);
          core.forEach((dropped) => {
            const smaller = core.filter((candidate) => candidate !== dropped);
            assert.equal(
              satisfiableByEnumeration(formalization, smaller, assumption),
              true,
              `${context} (without ${dropped.id})`,
            );
          });
        });
      },
    );
  });

  it(`return the first satisfying assignment in enumeration order (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: RANDOM_CASES }, () => randomFormalization(random)).forEach(
      (formalization, caseIndex) => {
        analyze(formalization).assumptions.forEach((assumption) => {
          const context = `seed ${seed}, case ${caseIndex}: ${JSON.stringify(formalization)}`;
          assert.deepEqual(
            findWitness(formalization.rules, assumption),
            firstByEnumeration(formalization.rules, assumption),
            context,
          );
        });
      },
    );
  });

  it("drops a rule the conflict does not need", () => {
    const rules = [
      rule("r0", [], "all", [lit("C")]),
      rule("r1", [], "all", [lit("A")]),
      rule("r2", [], "all", [lit("B")]),
      rule("r3", [lit("A")], "all", [lit("B", true)]),
    ];
    const kept = minimizeConflict(rules, { id: "a", description: "", literals: [] });
    assert.deepEqual(
      kept.map((candidate) => candidate.id),
      ["r1", "r2", "r3"],
    );
  });
});
