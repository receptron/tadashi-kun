import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fitsClauseForm, MAX_CLAUSE_LITERALS } from "../src/core/clauses.js";
import { checkExample } from "../src/core/examples.js";
import { permissionClashes } from "../src/core/permissionClashes.js";
import { comparisonsOf } from "../src/core/quantities.js";
import {
  quantityClauses,
  quantityClauseSize,
  type QuantityComparison,
} from "../src/core/quantityIntervals.js";
import { combinedClashes } from "../src/core/ruleCombinations.js";
import type { Assumption, Formalization, Rule } from "../src/core/schema.js";
import { SearchLimit, type Assignment } from "../src/core/search.js";
import {
  analyze,
  completeAssignment,
  findWitness,
  minimizeConflict,
  ruleHolds,
} from "../src/core/solve.js";
import { createRandom, lit, rule, seedFromEnv } from "./helpers.js";
import {
  compared,
  comparedFormalization,
  GENERATED_REACH,
  oracleHolds,
  randomComparedFormalization,
} from "./quantityHelpers.js";

const WITNESS_REACH = GENERATED_REACH + 2;
const range = Array.from({ length: 2 * WITNESS_REACH + 1 }, (__, index) => index - WITNESS_REACH);
const GENERATED_CASES = 300;

const plainIds = (formalization: Formalization): string[] =>
  formalization.predicates.filter((p) => p.comparison === undefined).map((p) => p.id);

const booleanRows = (ids: string[]): Assignment[] =>
  ids.reduce<Assignment[]>(
    (rows, id) =>
      rows.flatMap((row) => [
        { ...row, [id]: false },
        { ...row, [id]: true },
      ]),
    [{}],
  );

const valueRows = (quantities: string[]): Record<string, number>[] =>
  quantities.reduce<Record<string, number>[]>(
    (rows, quantity) => rows.flatMap((row) => range.map((x) => ({ ...row, [quantity]: x }))),
    [{}],
  );

// Brute force: some booleans and some integers meet every rule and the assumption.
const bruteForceHolds = (formalization: Formalization, assumption: Assumption): boolean => {
  const comparisons = comparisonsOf(formalization);
  const quantities = [...new Set(comparisons.map((comparison) => comparison.quantity))];
  return booleanRows(plainIds(formalization)).some((row) =>
    valueRows(quantities).some((values) => {
      const full: Assignment = {
        ...row,
        ...Object.fromEntries(
          comparisons.map((c) => [c.predicate, oracleHolds(c, values[c.quantity])]),
        ),
      };
      return (
        assumption.literals.every((literal) => full[literal.predicate] !== literal.negated) &&
        formalization.rules.every((candidate) => ruleHolds(candidate, full))
      );
    }),
  );
};

const realizable = (comparisons: QuantityComparison[], assignment: Assignment): boolean => {
  const quantities = [...new Set(comparisons.map((comparison) => comparison.quantity))];
  return quantities.every((quantity) =>
    range.some((x) =>
      comparisons
        .filter((comparison) => comparison.quantity === quantity)
        .every((comparison) => oracleHolds(comparison, x) === assignment[comparison.predicate]),
    ),
  );
};

const eachGenerated = (check: (formalization: Formalization, where: string) => void) => {
  const seed = seedFromEnv();
  console.log(`TADASHI_TEST_SEED=${seed}`);
  const random = createRandom(seed);
  Array.from({ length: GENERATED_CASES }, () => randomComparedFormalization(random)).forEach(
    (formalization) => check(formalization, `seed ${seed}: ${JSON.stringify(formalization)}`),
  );
};

describe("solving with comparisons, against brute force", () => {
  it("finds a witness exactly when some booleans and integers meet the rules", () => {
    eachGenerated((formalization, where) => {
      const analysis = analyze(formalization);
      analysis.assumptions.forEach((assumption) => {
        const conflict = analysis.conflicts.some((c) => c.assumption === assumption);
        assert.equal(!conflict, bruteForceHolds(formalization, assumption), where);
      });
    });
  });

  it("gives a model whose comparisons some integers meet and whose rules hold", () => {
    eachGenerated((formalization, where) => {
      const { model } = analyze(formalization);
      (model ?? []).forEach((assignment) => {
        assert.ok(realizable(comparisonsOf(formalization), assignment), where);
        formalization.rules.forEach((candidate) =>
          assert.ok(ruleHolds(candidate, assignment), where),
        );
      });
    });
  });

  it("names a conflict whose rules alone still fail, each one needed", () => {
    eachGenerated((formalization, where) => {
      const comparisons = comparisonsOf(formalization);
      analyze(formalization).conflicts.forEach(({ assumption, ruleIds }) => {
        const rules = formalization.rules.filter((candidate) => ruleIds.includes(candidate.id));
        assert.equal(findWitness(rules, assumption, comparisons), null, where);
        rules.forEach((needed) => {
          const without = rules.filter((candidate) => candidate !== needed);
          assert.notEqual(findWitness(without, assumption, comparisons), null, where);
        });
      });
    });
  });

  it("counts the background clauses exactly as they are built", () => {
    eachGenerated((formalization, where) => {
      const comparisons = comparisonsOf(formalization);
      const built = quantityClauses(comparisons).reduce((sum, clause) => sum + clause.length, 0);
      assert.equal(quantityClauseSize(comparisons), built, where);
    });
  });
});

const over5 = compared("Over5", ">", 5);
const atMost5 = compared("AtMost5", "<=", 5);
const from3 = compared("From3", ">=", 3);
const impossible: Assumption = {
  id: "both",
  description: "5 を超え、5 以下",
  literals: [lit("Over5"), lit("AtMost5")],
};

describe("solving with comparisons, chosen cases", () => {
  it("rules out a scene its comparisons alone forbid, with no rule to blame", () => {
    assert.equal(findWitness([], impossible, [over5, atMost5]), null);
    assert.deepEqual(
      minimizeConflict([rule("r", [], "all", [])], impossible, [over5, atMost5]),
      [],
    );
    assert.notEqual(findWitness([], impossible), null);
  });

  it("finds the conflict of two thresholds that overlap, and none when they are apart", () => {
    const overlap = comparedFormalization(
      ["Approved"],
      [over5, compared("From7", ">=", 7)],
      [
        rule("r1", [lit("Over5")], "all", [lit("Approved")]),
        rule("r2", [lit("From7")], "all", [lit("Approved", true)]),
      ],
      [[lit("From7")]],
    );
    assert.deepEqual(
      analyze(overlap).conflicts.map((conflict) => conflict.ruleIds),
      [["r1", "r2"]],
    );
    const apart = comparedFormalization(
      ["Approved"],
      [over5, atMost5],
      [
        rule("r1", [lit("Over5")], "all", [lit("Approved")]),
        rule("r2", [lit("AtMost5")], "all", [lit("Approved", true)]),
      ],
      [[lit("Over5")], [lit("AtMost5")]],
    );
    assert.deepEqual(analyze(apart).conflicts, []);
  });

  it("refuses a partial assignment whose comparisons no value meets", () => {
    const formalization = comparedFormalization(["A"], [over5, atMost5], [], []);
    assert.throws(
      () => completeAssignment({ Over5: true, AtMost5: true }, formalization),
      /比較の述語の真偽に合う量の値がありません/,
    );
  });

  it("decides comparisons the search never looked at by the chosen value", () => {
    const formalization = comparedFormalization(["A"], [over5, atMost5], [], []);
    assert.deepEqual(completeAssignment({ A: true, Over5: true }, formalization), {
      A: true,
      Over5: true,
      AtMost5: false,
    });
    assert.deepEqual(completeAssignment({}, formalization), {
      A: false,
      Over5: false,
      AtMost5: true,
    });
  });
});

describe("solving with comparisons, inputs and examples", () => {
  it("refuses comparisons that break the validated-input contract", () => {
    const assumption: Assumption = { id: "a", description: "", literals: [lit("Odd")] };
    assert.throws(() => findWitness([], assumption, [compared("Odd", ">", 1.5)]), /範囲の整数/);
    assert.throws(
      () => findWitness([], assumption, [compared("Odd", ">", 1), compared("Odd", "<", 0)]),
      /比較が二つ/,
    );
    assert.throws(
      () => findWitness([], assumption, [compared("Odd", ">", Number.MAX_SAFE_INTEGER)]),
      /範囲の整数/,
    );
  });

  it("judges an example whose comparisons cannot meet as impossible", () => {
    const result = checkExample([], { premise: [lit("Over5"), lit("AtMost5")], expected: [] }, [
      over5,
      atMost5,
    ]);
    assert.deepEqual(result, { kind: "impossible" });
  });
});

const EQUALITIES_PAST_THE_BUDGET = 1001;
const ENUMERABLE_PLUS_ONE = 21;
const FEW_EQUALITIES = 6;

describe("solving with comparisons, size limits", () => {
  it("counts the background clauses into the clause budget before building any", () => {
    const equalities = Array.from({ length: EQUALITIES_PAST_THE_BUDGET }, (__, index) =>
      compared(`E${index}`, "=", index),
    );
    assert.ok(quantityClauseSize(equalities) > MAX_CLAUSE_LITERALS);
    const assumption: Assumption = {
      id: "all",
      description: "",
      literals: equalities.map((equality) => lit(equality.predicate, true)),
    };
    assert.ok(fitsClauseForm([], assumption));
    assert.ok(!fitsClauseForm([], assumption, quantityClauseSize(equalities)));
    assert.throws(() => findWitness([], assumption, equalities), SearchLimit);
  });

  it("gives up rather than build clauses when only the background pushes them past the budget", () => {
    const wide = Array.from({ length: ENUMERABLE_PLUS_ONE }, (__, index) => lit(`P${index}`));
    const wideRule = rule("wide", wide, "all", [lit("Q")]);
    const equalities = Array.from({ length: FEW_EQUALITIES }, (__, index) =>
      compared(`E${index}`, "=", index),
    );
    const assumption: Assumption = {
      id: "none",
      description: "",
      literals: equalities.map((equality) => lit(equality.predicate, true)),
    };
    const perCopy = wide.length + 1;
    const copies = Math.floor((MAX_CLAUSE_LITERALS - equalities.length) / perCopy);
    const rules = Array.from({ length: copies }, () => wideRule);
    assert.ok(fitsClauseForm(rules, assumption));
    assert.ok(!fitsClauseForm(rules, assumption, quantityClauseSize(equalities)));
    assert.throws(() => findWitness(rules, assumption, equalities), SearchLimit);
  });

  it("leaves out the background of comparisons the search never uses", () => {
    const wide = Array.from({ length: ENUMERABLE_PLUS_ONE }, (__, index) => lit(`P${index}`));
    const unused = Array.from({ length: EQUALITIES_PAST_THE_BUDGET }, (__, index) =>
      compared(`E${index}`, "=", index),
    );
    const assumption: Assumption = { id: "wide", description: "", literals: wide };
    assert.notEqual(findWitness([rule("r", wide, "all", [lit("Q")])], assumption, unused), null);
  });

  it("checks the interval rule when the rules are too large for clauses", () => {
    const small: Rule = rule("r", [lit("P")], "all", [lit("Q")]);
    const copies = Math.ceil(MAX_CLAUSE_LITERALS / 2) + 1;
    const rules = Array.from({ length: copies }, () => small);
    assert.ok(!fitsClauseForm(rules, impossible));
    assert.equal(findWitness(rules, impossible, [over5, atMost5]), null);
    const possible = { ...impossible, literals: [lit("Over5"), lit("AtMost5", true)] };
    assert.notEqual(findWitness(rules, possible, [over5, atMost5]), null);
    const breaksRule = { ...possible, literals: [...possible.literals, lit("P"), lit("Q", true)] };
    assert.equal(findWitness(rules, breaksRule, [over5, atMost5]), null);
    const keepsRule = { ...possible, literals: [...possible.literals, lit("P"), lit("Q")] };
    assert.notEqual(findWitness(rules, keepsRule, [over5, atMost5]), null);
  });
});

describe("solving with comparisons, closed gaps", () => {
  it("charges a closed gap for every value named inside it", () => {
    const comparisons = [
      compared("AtMost0", "<=", 0),
      compared("AtMost2", "<=", 2),
      compared("Is1", "=", 1),
      compared("Is2", "=", 2),
    ];
    const clauses = quantityClauses(comparisons);
    const built = clauses.reduce((sum, clause) => sum + clause.length, 0);
    assert.equal(quantityClauseSize(comparisons), built);
    const GAP_LITERALS = 4;
    assert.ok(
      clauses.some(
        (clause) =>
          clause.length === GAP_LITERALS &&
          ["AtMost0", "AtMost2", "Is1", "Is2"].every((id) =>
            clause.some((literal) => literal.predicate === id),
          ),
      ),
    );
  });
});

describe("scene searches apply the interval rule", () => {
  const ACT = "Act";
  const permission = {
    id: "permission1",
    article: "第3条",
    source: "",
    when: [lit("AtMost5")],
    permits: lit(ACT),
  };
  const rulesAgainst = (condition: QuantityComparison) =>
    comparedFormalization(
      [ACT],
      [atMost5, condition],
      [rule("r1", [lit(condition.predicate)], "all", [lit(ACT, true)])],
    );

  it("finds no permission clash where the scene is impossible, and one where it overlaps", () => {
    const apart = rulesAgainst(over5);
    assert.deepEqual(permissionClashes(apart, analyze(apart), [permission]).clashes, []);
    const overlapping = rulesAgainst(from3);
    const clashes = permissionClashes(overlapping, analyze(overlapping), [permission]).clashes;
    assert.deepEqual(
      clashes.map((clash) => clash.ruleIds),
      [["r1"]],
    );
  });

  it("finds no rule combination clash where both conditions cannot hold", () => {
    const pair = (other: QuantityComparison) =>
      comparedFormalization(
        [ACT],
        [atMost5, other],
        [
          rule("r1", [lit("AtMost5")], "all", [lit(ACT)]),
          rule("r2", [lit(other.predicate)], "all", [lit(ACT, true)]),
        ],
      );
    const apart = pair(over5);
    assert.deepEqual(combinedClashes(apart, analyze(apart)).clashes, []);
    const overlapping = pair(from3);
    assert.deepEqual(
      combinedClashes(overlapping, analyze(overlapping)).clashes.map((clash) => clash.ruleIds),
      [["r1", "r2"]],
    );
  });
});
