import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { firstSatisfying } from "../src/core/search.js";
import { lit } from "./helpers.js";

const STEP_LIMIT = 10;
const FORCED = 480;
const CHAIN = 1000;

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
      /上限 1 手のうちに調べ終わりませんでした/,
    );
    assert.equal(firstSatisfying(ids, everyAssignmentExcluded, STEP_LIMIT), null);
  });

  it("takes one step per predicate when every value is forced", () => {
    const ids = Array.from({ length: FORCED }, (__, index) => `A${index}`);
    const units = ids.map((id) => [lit(id)]);
    const witness = firstSatisfying(ids, units, ids.length + 1);
    assert.ok(witness !== null);
    assert.ok(ids.every((id) => witness[id]));
  });

  it("fixes values forced before any choice without searching for them", () => {
    const ids = Array.from({ length: CHAIN }, (__, index) => `P${String(index).padStart(4, "0")}`);
    const implications = ids.slice(1).map((id, index) => [lit(ids[index], true), lit(id)]);
    const lastDenied = [lit(ids[ids.length - 1], true)];
    const witness = firstSatisfying(ids, [...implications, lastDenied], 1);
    assert.ok(witness !== null);
    assert.deepEqual(Object.keys(witness), ids);
    assert.ok(ids.every((id) => witness[id] === false));
  });
});
