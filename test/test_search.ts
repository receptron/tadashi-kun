import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { firstSatisfying } from "../src/core/search.js";
import type { Literal } from "../src/core/schema.js";
import { createRandom, lit, seedFromEnv } from "./helpers.js";

const STEP_LIMIT = 1000;
// Literal looks per predicate for inputs whose values are all forced.
const STEPS_PER_PREDICATE = 10;
const FORCED = 480;
const CHAIN = 1000;
const RANDOM_CASES = 2000;
// All the looking one two-literal clause takes, from root facts to the decision; any look that went
// uncounted would let it finish within fewer.
const ONE_CLAUSE_STEPS = 14;
// The same for a clause whose first solution has to be searched again, copying what is fixed.
const RESOLVED_CLAUSE_STEPS = 25;
const RANDOM_IDS = ["A", "B", "C", "D", "E", "F"];
const MAX_CLAUSES = 10;
const MAX_CLAUSE_WIDTH = 3;

type Clause = Literal[];

const pick = (random: () => number, count: number): number => Math.floor(random() * count);

const randomClauses = (random: () => number): Clause[] =>
  Array.from({ length: pick(random, MAX_CLAUSES + 1) }, () =>
    Array.from({ length: 1 + pick(random, MAX_CLAUSE_WIDTH) }, () =>
      lit(RANDOM_IDS[pick(random, RANDOM_IDS.length)], random() < 0.5),
    ),
  );

// Every assignment in plain enumeration order: ids as given, false before true.
const firstByEnumeration = (ids: string[], clauses: Clause[]) => {
  const ordered = Array.from({ length: 2 ** ids.length }, (__, rank) =>
    Object.fromEntries(
      ids.map((id, position) => [id, ((rank >> (ids.length - 1 - position)) & 1) === 1]),
    ),
  );
  const holds = (assignment: Record<string, boolean>, literal: Literal) =>
    assignment[literal.predicate] === !literal.negated;
  return (
    ordered.find((assignment) =>
      clauses.every((clause) => clause.some((literal) => holds(assignment, literal))),
    ) ?? null
  );
};

describe("firstSatisfying", () => {
  it("is null for an empty clause and the empty assignment for no clauses", () => {
    assert.equal(firstSatisfying(["A"], [[]], STEP_LIMIT), null);
    assert.deepEqual(firstSatisfying([], [], STEP_LIMIT), {});
  });

  it("tries false before true, in the order the ids are given", () => {
    assert.deepEqual(firstSatisfying(["A", "B"], [[lit("A"), lit("B")]], STEP_LIMIT), {
      A: false,
      B: true,
    });
    assert.deepEqual(firstSatisfying(["B", "A"], [[lit("A"), lit("B")]], STEP_LIMIT), {
      B: false,
      A: true,
    });
  });

  it("stops with a plain message once the step limit runs out", () => {
    const ids = ["A", "B", "C"];
    // One clause per assignment, each ruling that assignment out: unsatisfiable, and no clause
    // becomes a unit until two of the three are set, so the search has to take several steps.
    const everyAssignmentExcluded = Array.from({ length: 2 ** ids.length }, (__, mask) =>
      ids.map((id, bit) => lit(id, (mask & (1 << bit)) === 0)),
    );
    assert.throws(
      () => firstSatisfying(ids, everyAssignmentExcluded, 1),
      /上限 1 手のうちに調べ終わりませんでした）。条文を減らした文章か、いくつかに分けた文章を、それぞれ別の名前（.txt などの前の部分を変えた名前）のファイルに保存して、check で調べてください（分けて調べると、分けた部分どうしにまたがる矛盾は見つけられません）$/,
    );
    assert.equal(firstSatisfying(ids, everyAssignmentExcluded, STEP_LIMIT), null);
  });

  it("needs work in proportion to the predicates when every value is forced", () => {
    const ids = Array.from({ length: FORCED }, (__, index) => `A${index}`);
    const units = ids.map((id) => [lit(id)]);
    const witness = firstSatisfying(ids, units, ids.length * STEPS_PER_PREDICATE);
    assert.ok(witness !== null);
    assert.ok(ids.every((id) => witness[id]));
  });

  it("fixes values forced before any choice without searching for them", () => {
    const ids = Array.from({ length: CHAIN }, (__, index) => `P${String(index).padStart(4, "0")}`);
    const implications = ids.slice(1).map((id, index) => [lit(ids[index], true), lit(id)]);
    const lastDenied = [lit(ids[ids.length - 1], true)];
    const witness = firstSatisfying(
      ids,
      [...implications, lastDenied],
      ids.length * STEPS_PER_PREDICATE,
    );
    assert.ok(witness !== null);
    assert.deepEqual(Object.keys(witness), ids);
    assert.ok(ids.every((id) => witness[id] === false));
  });

  const seed = seedFromEnv();
  it(`returns what plain enumeration returns first, for generated clauses (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: RANDOM_CASES }, () => randomClauses(random)).forEach((clauses) =>
      assert.deepEqual(
        firstSatisfying(RANDOM_IDS, clauses, Infinity),
        firstByEnumeration(RANDOM_IDS, clauses),
        JSON.stringify(clauses),
      ),
    );
  });
  it("counts every look at a clause, from the root facts to the decision", () => {
    const clauses = [[lit("A", true), lit("B", true)]];
    assert.throws(() => firstSatisfying(["A", "B"], clauses, ONE_CLAUSE_STEPS - 1), /上限/);
    assert.deepEqual(firstSatisfying(["A", "B"], clauses, ONE_CLAUSE_STEPS), {
      A: false,
      B: false,
    });
    const resolved = [[lit("A"), lit("B")]];
    assert.throws(() => firstSatisfying(["A", "B"], resolved, RESOLVED_CLAUSE_STEPS - 1), /上限/);
    assert.deepEqual(firstSatisfying(["A", "B"], resolved, RESOLVED_CLAUSE_STEPS), {
      A: false,
      B: true,
    });
  });
});
