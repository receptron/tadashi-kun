import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  canonicalComparison,
  COMPARISON_OPERATORS,
  isComparableValue,
  quantityClauses,
  quantityValue,
  quantityValues,
  type ComparisonOperator,
  type QuantityComparison,
} from "../src/core/quantityIntervals.js";
import type { Assignment, Clause } from "../src/core/search.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const compare = (
  predicate: string,
  operator: ComparisonOperator,
  value: number,
  quantity = "Fare",
): QuantityComparison => ({ predicate, quantity, operator, value });

// The oracle's own reading of each operator, so a wrong production table cannot agree with itself.
const ORACLE: Record<ComparisonOperator, (x: number, value: number) => boolean> = {
  "<": (x, value) => x < value,
  "<=": (x, value) => x <= value,
  ">": (x, value) => x > value,
  ">=": (x, value) => x >= value,
  "=": (x, value) => x === value,
  "!=": (x, value) => x !== value,
};
const ORACLE_OPERATORS: ComparisonOperator[] = ["<", "<=", ">", ">=", "=", "!="];

const oracleHolds = (comparison: QuantityComparison, x: number): boolean =>
  ORACLE[comparison.operator](x, comparison.value);

const ownTruth = (assignment: Assignment, predicate: string): boolean | undefined =>
  Object.hasOwn(assignment, predicate) && typeof assignment[predicate] === "boolean"
    ? assignment[predicate]
    : undefined;

const withInherited = (inherited: Assignment, own: Assignment): Assignment => {
  const assignment: Assignment = { ...own };
  Object.setPrototypeOf(assignment, inherited);
  return assignment;
};

const satisfies = (clauses: readonly Clause[], assignment: Assignment): boolean =>
  clauses.every((clause) =>
    clause.some((literal) => ownTruth(assignment, literal.predicate) === !literal.negated),
  );

const assignmentsOf = (predicates: readonly string[]): Assignment[] =>
  predicates.reduce<Assignment[]>(
    (partial, predicate) =>
      partial.flatMap((assignment) => [
        { ...assignment, [predicate]: false },
        { ...assignment, [predicate]: true },
      ]),
    [{}],
  );

const GENERATED_VALUE_REACH = 3;
// Any truth values some integer gives are given by one within a step of the constants.
const WITNESS_REACH = GENERATED_VALUE_REACH + 2;
const witnessRange = Array.from(
  { length: 2 * WITNESS_REACH + 1 },
  (__, index) => index - WITNESS_REACH,
);

const integerGives = (
  comparisons: readonly QuantityComparison[],
  assignment: Assignment,
  x: number,
): boolean =>
  comparisons.every((comparison) => {
    const truth = ownTruth(assignment, comparison.predicate);
    return truth === undefined || oracleHolds(comparison, x) === truth;
  });

const quantitiesOf = (comparisons: readonly QuantityComparison[]): string[] => [
  ...new Set(comparisons.map((comparison) => comparison.quantity)),
];

// Brute force: every quantity has some integer in the range agreeing with the assignment.
const realizable = (comparisons: readonly QuantityComparison[], assignment: Assignment): boolean =>
  quantitiesOf(comparisons).every((quantity) =>
    witnessRange.some((x) =>
      integerGives(
        comparisons.filter((comparison) => comparison.quantity === quantity),
        assignment,
        x,
      ),
    ),
  );

const randomComparisons = (random: () => number): QuantityComparison[] => {
  const count = 1 + Math.floor(random() * 7);
  const quantities = random() < 0.3 ? ["Fare", "Days"] : ["Fare"];
  return Array.from({ length: count }, (__, index) =>
    compare(
      `P${index}`,
      ORACLE_OPERATORS[Math.floor(random() * ORACLE_OPERATORS.length)],
      Math.floor(random() * (2 * GENERATED_VALUE_REACH + 1)) - GENERATED_VALUE_REACH,
      quantities[Math.floor(random() * quantities.length)],
    ),
  );
};

const GENERATED_CASES = 400;

const eachGenerated = (check: (comparisons: QuantityComparison[], seed: number) => void): void => {
  const seed = seedFromEnv();
  console.log(`TADASHI_TEST_SEED=${seed}`);
  const random = createRandom(seed);
  Array.from({ length: GENERATED_CASES }, () => randomComparisons(random)).forEach((comparisons) =>
    check(comparisons, seed),
  );
};

const predicatesOf = (comparisons: readonly QuantityComparison[]): string[] =>
  comparisons.map((comparison) => comparison.predicate);

const label = (comparisons: readonly QuantityComparison[], assignment: Assignment, seed: number) =>
  `seed ${seed}: ${JSON.stringify(comparisons)} ${JSON.stringify(assignment)}`;

describe("quantity intervals against brute force", () => {
  test("the clauses allow exactly the truth values some integers give", () => {
    eachGenerated((comparisons, seed) => {
      const clauses = quantityClauses(comparisons);
      assignmentsOf(predicatesOf(comparisons)).forEach((assignment) => {
        assert.equal(
          satisfies(clauses, assignment),
          realizable(comparisons, assignment),
          label(comparisons, assignment, seed),
        );
      });
    });
  });

  test("a value is found exactly when one exists, and it fits", () => {
    eachGenerated((comparisons, seed) => {
      const dropped = new Set(predicatesOf(comparisons).filter((__, index) => index % 3 === 2));
      const kept = predicatesOf(comparisons).filter((predicate) => !dropped.has(predicate));
      assignmentsOf(kept).forEach((assignment) => {
        const values = quantityValues(comparisons, assignment);
        const where = label(comparisons, assignment, seed);
        assert.equal(values !== null, realizable(comparisons, assignment), where);
        if (values === null) return;
        comparisons.forEach((comparison) => {
          assert.ok(Number.isSafeInteger(values[comparison.quantity]), where);
          assert.ok(integerGives([comparison], assignment, values[comparison.quantity]), where);
        });
      });
    });
  });

  test("the clauses mention only the comparison predicates", () => {
    eachGenerated((comparisons, seed) => {
      const known = new Set(predicatesOf(comparisons));
      quantityClauses(comparisons)
        .flat()
        .forEach((literal) => assert.ok(known.has(literal.predicate), `seed ${seed}`));
    });
  });
});

describe("canonical comparisons", () => {
  test("the exported operators are exactly the six the oracle knows", () => {
    assert.deepEqual([...COMPARISON_OPERATORS].sort(), [...ORACLE_OPERATORS].sort());
  });

  test("each operator becomes x <= c or x = c, negated or not", () => {
    assert.deepEqual(canonicalComparison("<=", 5), {
      bound: { kind: "atMost", value: 5 },
      negated: false,
    });
    assert.deepEqual(canonicalComparison("<", 5), {
      bound: { kind: "atMost", value: 4 },
      negated: false,
    });
    assert.deepEqual(canonicalComparison(">", 5), {
      bound: { kind: "atMost", value: 5 },
      negated: true,
    });
    assert.deepEqual(canonicalComparison(">=", 5), {
      bound: { kind: "atMost", value: 4 },
      negated: true,
    });
    assert.deepEqual(canonicalComparison("=", 5), {
      bound: { kind: "equals", value: 5 },
      negated: false,
    });
    assert.deepEqual(canonicalComparison("!=", 5), {
      bound: { kind: "equals", value: 5 },
      negated: true,
    });
  });

  test("the canonical form agrees with the operator on every nearby integer", () => {
    ORACLE_OPERATORS.forEach((operator) => {
      const { bound, negated } = canonicalComparison(operator, 0);
      witnessRange.forEach((x) => {
        const boundHolds = bound.kind === "atMost" ? x <= bound.value : x === bound.value;
        assert.equal(boundHolds !== negated, oracleHolds(compare("P", operator, 0), x));
      });
    });
  });

  test("only integers whose neighbours stay exact are comparable", () => {
    assert.ok(isComparableValue(0));
    assert.ok(isComparableValue(30000));
    assert.ok(isComparableValue(-7));
    assert.ok(isComparableValue(Number.MAX_SAFE_INTEGER - 1));
    assert.ok(isComparableValue(-(Number.MAX_SAFE_INTEGER - 1)));
    assert.ok(!isComparableValue(Number.MAX_SAFE_INTEGER));
    assert.ok(!isComparableValue(Number.MIN_SAFE_INTEGER));
    assert.ok(!isComparableValue(1.5));
    assert.ok(!isComparableValue(Number.NaN));
    assert.ok(!isComparableValue(Number.POSITIVE_INFINITY));
  });
});

describe("quantity intervals, chosen cases", () => {
  test("no comparisons give no clauses and no values", () => {
    assert.deepEqual(quantityClauses([]), []);
    assert.deepEqual(quantityValues([], {}), {});
  });

  test("a single comparison needs no clause, and either truth value has a value", () => {
    const over = [compare("Over", ">", 30000)];
    assert.deepEqual(quantityClauses(over), []);
    assert.equal(quantityValue(over, { Over: true }), 30001);
    assert.equal(quantityValue(over, { Over: false }), 30000);
    assert.equal(quantityValue(over, {}), 0);
  });

  test("only not-equal comparisons step past the excluded values", () => {
    const notEqual = [compare("Not0", "!=", 0), compare("Not1", "!=", 1)];
    assert.equal(quantityValue(notEqual, { Not0: true, Not1: true }), 2);
    assert.equal(quantityValue(notEqual, { Not0: false, Not1: true }), 0);
    assert.equal(quantityValue(notEqual, { Not0: false, Not1: false }), null);
    assert.ok(!satisfies(quantityClauses(notEqual), { Not0: false, Not1: false }));
    assert.ok(satisfies(quantityClauses(notEqual), { Not0: true, Not1: true }));
  });

  test("equal lower and upper bounds leave one value, and excluding it leaves none", () => {
    const exact = [
      compare("AtLeast", ">=", 5),
      compare("AtMost", "<=", 5),
      compare("Not5", "!=", 5),
    ];
    assert.equal(quantityValue(exact, { AtLeast: true, AtMost: true, Not5: false }), 5);
    assert.equal(quantityValue(exact, { AtLeast: true, AtMost: true, Not5: true }), null);
    assert.ok(!satisfies(quantityClauses(exact), { AtLeast: true, AtMost: true, Not5: true }));
  });

  test("contradictory bounds have no value and no model", () => {
    const apart = [compare("Over5", ">", 5), compare("Under3", "<", 3)];
    assert.equal(quantityValue(apart, { Over5: true, Under3: true }), null);
    assert.ok(!satisfies(quantityClauses(apart), { Over5: true, Under3: true }));
    assert.ok(satisfies(quantityClauses(apart), { Over5: false, Under3: false }));
  });

  test("no integer lies strictly between neighbours", () => {
    const between = [compare("Over2", ">", 2), compare("Under3", "<", 3)];
    assert.equal(quantityValue(between, { Over2: true, Under3: true }), null);
    assert.ok(!satisfies(quantityClauses(between), { Over2: true, Under3: true }));
    assert.ok(!satisfies(quantityClauses(between), { Over2: false, Under3: false }));
  });
});

describe("quantity intervals, aliases and gaps", () => {
  test("two ways of writing one bound are tied together", () => {
    const same = [compare("Over", ">", 30000), compare("From", ">=", 30001)];
    assert.ok(!satisfies(quantityClauses(same), { Over: true, From: false }));
    assert.ok(!satisfies(quantityClauses(same), { Over: false, From: true }));
    assert.ok(satisfies(quantityClauses(same), { Over: true, From: true }));
  });

  test("a gap is empty only when every integer in it is excluded", () => {
    const gap = [
      compare("From1", ">=", 1),
      compare("To3", "<=", 3),
      compare("Not1", "!=", 1),
      compare("Not2", "!=", 2),
    ];
    const open = { From1: true, To3: true, Not1: true, Not2: true };
    assert.equal(quantityValue(gap, open), 3);
    assert.ok(satisfies(quantityClauses(gap), open));
    const closed = [...gap, compare("Not3", "!=", 3)];
    assert.equal(quantityValue(closed, { ...open, Not3: true }), null);
    assert.ok(!satisfies(quantityClauses(closed), { ...open, Not3: true }));
  });

  test("both bounds start from the lower one", () => {
    const narrow = [compare("From1", ">=", 1), compare("To3", "<=", 3), compare("Not1", "!=", 1)];
    assert.equal(quantityValue(narrow, { From1: true, To3: true, Not1: true }), 2);
  });

  test("an upper bound alone counts down past excluded values", () => {
    const below = [compare("Under", "<", 10), compare("Not9", "!=", 9)];
    assert.equal(quantityValue(below, { Under: true, Not9: true }), 8);
    const twice = [compare("Under", "<", 10), compare("Not8", "!=", 8), compare("Not9", "!=", 9)];
    assert.equal(quantityValue(twice, { Under: true, Not8: true, Not9: true }), 7);
  });
});

describe("quantity intervals, edges, inheritance and separate quantities", () => {
  test("values at the edge of the comparable range stay exact", () => {
    const top = Number.MAX_SAFE_INTEGER - 1;
    const high = [compare("Over", ">", top - 1)];
    assert.equal(quantityValue(high, { Over: true }), top);
    const low = [compare("Under", "<", -top + 1)];
    assert.equal(quantityValue(low, { Under: true }), -top);
    const beyondTop = quantityValue([compare("Over", ">", top)], { Over: true });
    assert.equal(beyondTop, Number.MAX_SAFE_INTEGER);
    assert.ok(Number.isSafeInteger(beyondTop));
    const beyondBottom = quantityValue([compare("Under", "<", -top)], { Under: true });
    assert.equal(beyondBottom, Number.MIN_SAFE_INTEGER);
    assert.ok(Number.isSafeInteger(beyondBottom));
    assert.equal(quantityValue([compare("Under", "<", top)], { Under: true }), top - 1);
    assert.equal(quantityValue([compare("Over", ">", -top)], { Over: true }), -top + 1);
  });

  test("inherited truth values constrain nothing", () => {
    const apart = [compare("Over5", ">", 5), compare("Under3", "<", 3)];
    const inheritsTrue = withInherited({ Over5: true }, { Under3: true });
    assert.equal(quantityValue(apart, inheritsTrue), 2);
    assert.deepEqual(quantityValues(apart, inheritsTrue), { Fare: 2 });
    const upTo = [compare("AtMost5", "<=", 5), compare("Under3", "<", 3)];
    const inheritsFalse = withInherited({ AtMost5: false }, { Under3: true });
    assert.equal(quantityValue(upTo, inheritsFalse), 2);
  });

  test("an own key holding no boolean constrains nothing", () => {
    const apart = [compare("Over5", ">", 5), compare("Under3", "<", 3)];
    const assignment: Assignment = { Under3: true };
    Object.defineProperty(assignment, "Over5", { value: undefined, enumerable: true });
    assert.equal(quantityValue(apart, assignment), 2);
  });

  test("quantities do not constrain each other", () => {
    const two = [compare("FareOver", ">", 100, "Fare"), compare("DaysUnder", "<", 100, "Days")];
    assert.deepEqual(quantityClauses(two), []);
    assert.deepEqual(quantityValues(two, { FareOver: true, DaysUnder: false }), {
      Fare: 101,
      Days: 100,
    });
    const clash = [...two, compare("FareUnder", "<", 50, "Fare")];
    assert.equal(quantityValues(clash, { FareOver: true, DaysUnder: true, FareUnder: true }), null);
  });
});
