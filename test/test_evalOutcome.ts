import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { PermissionBlock } from "../src/core/permissionExtraction.js";
import type { Formalization, Permission } from "../src/core/schema.js";
import type { State } from "../src/core/state.js";
import { describeOutcome, scoreFolder, type Case, type Outcome } from "../eval/run.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { mayWorkRemotely, stateOf, textOf, withBlock } from "./permissionsStepFakes.js";
import { comparedFormalization, compared } from "./quantityHelpers.js";

const NAME = "例";

// The outcome the runner builds from a save left in the case's folder, as after a real check.
const outcomeFor = (expectation: Case["expectation"], state: State): Outcome => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "tadashi-eval-test-"));
  try {
    writeFileSync(path.join(folder, `${NAME}.tadashi.json`), textOf(state));
    const item = { name: NAME, document: path.join(folder, `${NAME}.txt`), expectation };
    return scoreFolder(item, 1, folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
};

const plain = { conflict: false, lines: [] };
const expecting = (permissions: { clash: boolean; lines: string[] }) => ({ ...plain, permissions });
const banned = (id: string, condition: string, article: string) => ({
  ...rule(id, [lit(condition)], "all", [lit("Remote", true)]),
  article,
});
const saved = (formalization: Formalization, block: PermissionBlock): State =>
  withBlock(stateOf({ formalization }), block);
const permitting = (more: Partial<Permission>): Permission => ({ ...mayWorkRemotely, ...more });

// 第1条 forbids working remotely in training.
const training = formalizationOf(
  ["Remote", "Training", "Night"],
  [banned("rule1", "Training", "第1条")],
);

describe("the runner's outcome for a case that expects permissions", () => {
  it("scores the saved permissions beside the conflicts", () => {
    const state = saved(training, { predicates: [], permissions: [mayWorkRemotely] });
    const outcome = outcomeFor(expecting({ clash: true, lines: ["第2条", "第1条"] }), state);
    assert.equal(outcome.verdict, "当たり");
    assert.deepEqual(outcome.permissions, {
      verdict: "当たり",
      found: [["第2条", "第1条"]],
      setAside: [],
      undecided: false,
      detail: "",
    });
  });

  it("fails the permissions alone when the saved block is invalid", () => {
    const state = { ...stateOf({ formalization: training }), permissions: { broken: true } };
    const outcome = outcomeFor(expecting({ clash: true, lines: ["第2条", "第1条"] }), state);
    assert.equal(outcome.verdict, "当たり");
    assert.equal(outcome.permissions?.verdict, "失敗");
    assert.equal(outcome.permissions?.detail, "保存した許可を使えません（invalid）");
  });

  it("does not count a clash only another permission makes", () => {
    const outsideTraining = permitting({ when: [lit("Training", true)] });
    const second = permitting({ id: "permission2", article: "第3条" });
    const state = saved(training, { predicates: [], permissions: [outsideTraining, second] });
    const outcome = outcomeFor(expecting({ clash: true, lines: ["第2条", "第1条"] }), state);
    assert.equal(outcome.permissions?.verdict, "別のぶつかり");
    assert.deepEqual(outcome.permissions?.found, [["第3条", "第1条"]]);
  });

  it("does not pool lines split across two clashes", () => {
    const both = formalizationOf(
      ["Remote", "Training", "Night"],
      [banned("rule1", "Training", "第1条"), banned("rule3", "Night", "第3条")],
    );
    const state = saved(both, { predicates: [], permissions: [mayWorkRemotely] });
    const outcome = outcomeFor(
      expecting({ clash: true, lines: ["第2条", "第1条", "第3条"] }),
      state,
    );
    assert.equal(outcome.permissions?.verdict, "別のぶつかり");
    assert.equal(outcome.permissions?.found.length, 2);
  });
});

const THRESHOLD_YEN = 30000;
// 第1条 forbids working remotely on a trip costing more than the threshold.
const costly = comparedFormalization(
  ["Remote"],
  [compared("FareOver", ">", THRESHOLD_YEN)],
  [banned("rule1", "FareOver", "第1条")],
);
const upTo = {
  id: "FareUpTo",
  label: `Fare <= ${THRESHOLD_YEN}`,
  comparison: { quantity: "Fare", operator: "<=" as const, value: THRESHOLD_YEN },
};

describe("the runner's outcome with a comparison the reading declared", () => {
  it("searches the declared comparison, which keeps the permission clear of the ban", () => {
    const cheap = permitting({ when: [lit("FareUpTo")] });
    const state = saved(costly, { predicates: [upTo], permissions: [cheap] });
    const outcome = outcomeFor(expecting({ clash: false, lines: [] }), state);
    assert.equal(outcome.permissions?.verdict, "当たり", JSON.stringify(outcome));
    const always = saved(costly, { predicates: [upTo], permissions: [mayWorkRemotely] });
    const control = outcomeFor(expecting({ clash: false, lines: [] }), always);
    assert.equal(control.permissions?.verdict, "誤検出", JSON.stringify(control));
  });
});

describe("the runner's outcome without the field, or with an undecided search", () => {
  it("leaves out the permissions of a case that does not expect them", () => {
    const state = saved(training, { predicates: [], permissions: [mayWorkRemotely] });
    assert.deepEqual(outcomeFor(plain, state), {
      name: NAME,
      run: 1,
      verdict: "当たり",
      found: [],
      rules: 1,
      detail: "",
    });
  });

  it("warns in the line and the JSON when every scene holds a conflict", () => {
    const clashing = formalizationOf(
      ["Remote", "Training"],
      [
        rule("rule1", [lit("Training")], "all", [lit("Remote")]),
        banned("rule2", "Training", "第1条"),
      ],
      [[lit("Training")]],
    );
    const state = saved(clashing, { predicates: [], permissions: [mayWorkRemotely] });
    const outcome = outcomeFor(expecting({ clash: false, lines: [] }), state);
    assert.equal(outcome.permissions?.verdict, "当たり");
    assert.equal(outcome.permissions?.undecided, true);
    assert.ok(JSON.stringify(outcome).includes('"undecided":true'));
    assert.ok(describeOutcome(outcome).includes("調べきれなかった場面があります"));
  });
});
