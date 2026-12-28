import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { generateLean } from "../src/core/lean.js";
import { textWithPermissions } from "../src/core/permissionExtraction.js";
import { PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { comparisonOf, comparisonsOf } from "../src/core/quantities.js";
import { parseSavedJson } from "../src/core/savedJson.js";
import {
  permissionBasisDigest,
  savedPermissions,
  type PermissionBasis,
} from "../src/core/savedPermissions.js";
import { formalizationSchema, type Formalization } from "../src/core/schema.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { emptyState, stateSchema } from "../src/core/state.js";
import { analyze, findWitness, minimizeConflict } from "../src/core/solve.js";
import { validateFormalization } from "../src/core/validate.js";
import { countsAfter } from "../src/node/rewriteOutputs.js";
import { runCli } from "./cliRun.js";
import { inTempDir } from "./cliFakes.js";
import { examplePath, lit, loadExample, rule } from "./helpers.js";
import {
  formalization as stepFormalization,
  run,
  stateOf,
  textOf,
} from "./permissionsStepFakes.js";
import { compared, comparedFormalization } from "./quantityHelpers.js";
import { checkedState } from "./rewriteCliRun.js";

const atMost5 = compared("L", "<=", 5);

// A comparison object that also names another predicate, as a hand-made browser input might.
const smuggled = (assumed: string): Formalization => {
  const base = comparedFormalization(
    ["B"],
    [atMost5],
    [rule("r1", [], "all", [lit("L")])],
    [[lit(assumed)]],
  );
  const elsewhere = { predicate: "B", quantity: "Fare", operator: ">" as const, value: 5 };
  return {
    ...base,
    predicates: [...base.predicates, { id: "A", label: "A", comparison: elsewhere }],
  };
};

const everything = (formalization: Formalization) => {
  const analysis = analyze(formalization);
  return {
    analysis,
    problems: validateFormalization(formalization),
    lean: generateLean(formalization, analysis).source,
  };
};

describe("a comparison is always the predicate's own", () => {
  ["B", "A"].forEach((assumed) => {
    it(`agrees with the saved form when assuming ${assumed}`, () => {
      const direct = smuggled(assumed);
      const parsed = formalizationSchema.parse(JSON.parse(JSON.stringify(direct)));
      assert.deepEqual(everything(direct), everything(parsed));
      assert.deepEqual(
        comparisonsOf(direct).map((comparison) => comparison.predicate),
        ["L", "A"],
      );
    });
  });

  it("finds the conflict of A with L, and none for B", () => {
    assert.equal(analyze(smuggled("A")).conflicts.length, 1);
    assert.equal(analyze(smuggled("B")).conflicts.length, 0);
  });
});

describe("comparisons handed to the solver directly", () => {
  const assumption = { id: "a", description: "", literals: [lit("P")] };

  it("are checked even when there is no rule to reduce", () => {
    assert.throws(() => minimizeConflict([], assumption, [compared("P", ">", 0.5)]), /整数/);
  });

  it("refuse an operator that is not one of the six", () => {
    const malformed = compared("P", ">", 1);
    Reflect.set(malformed, "operator", "=>");
    assert.throws(() => findWitness([], assumption, [malformed]), /比べ方「=>」は使えません/);
    assert.throws(() => minimizeConflict([], assumption, [malformed]), /比べ方「=>」は使えません/);
  });
});

const FRACTION_SOURCE = "5.9999999999999999";
const PLACEHOLDER = 424242;

const savedTextWith = (value: string): string => {
  const formalization = comparedFormalization(
    ["Approved"],
    [compared("Over", ">", PLACEHOLDER)],
    [rule("r1", [lit("Over")], "all", [lit("Approved")])],
  );
  const state = { ...emptyState("規程.txt"), sourceDigest: "source-v1:abc", formalization };
  return JSON.stringify(state, null, 2).replace(`"value": ${PLACEHOLDER}`, `"value": ${value}`);
};

describe("a compared value is judged by what the file says", () => {
  it("refuses a fraction that JavaScript would round to an integer", () => {
    assert.equal(stateSchema.safeParse(JSON.parse(savedTextWith(FRACTION_SOURCE))).success, true);
    assert.throws(
      () => parseSavedJson(savedTextWith(FRACTION_SOURCE)),
      /「5.9999999999999999」は整数ではありません/,
    );
    assert.throws(() => parseSavedJson(savedTextWith("6.0")), /整数ではありません/);
    assert.throws(() => parseSavedJson(savedTextWith("6e0")), /整数ではありません/);
    assert.ok(stateSchema.safeParse(parseSavedJson(savedTextWith("6"))).success);
    assert.ok(stateSchema.safeParse(parseSavedJson(savedTextWith("-6"))).success);
  });

  it("will not write permissions into a save it cannot read exactly", () => {
    const block = { predicates: [], permissions: [] };
    assert.notEqual(textWithPermissions(savedTextWith("6"), block), null);
    assert.equal(textWithPermissions(savedTextWith(FRACTION_SOURCE), block), null);
  });

  it("reads every other number as JSON.parse does", () => {
    const text = readFileSync(examplePath("出張規程.tadashi.json"), "utf8");
    assert.deepEqual(parseSavedJson(text), JSON.parse(text));
    const numbers = '{"value": 1.5, "a": {"value": 2.0, "quantity": "x"}, "b": [1e3]}';
    assert.deepEqual(parseSavedJson(numbers), JSON.parse(numbers));
  });

  it("stops the command line on a raw file with the fraction", () => {
    inTempDir((dir) => {
      const name = "出張規程-修正版";
      const source = path.join(dir, `${name}.txt`);
      const stateFile = path.join(dir, `${name}.tadashi.json`);
      copyFileSync(examplePath(`${name}.txt`), source);
      const state = loadExample(`${name}.tadashi.json`);
      const saved: unknown = JSON.parse(readFileSync(examplePath(`${name}.tadashi.json`), "utf8"));
      assert.ok(typeof saved === "object" && saved !== null);
      const withQuantity = comparedFormalization([], [compared("Over", ">", PLACEHOLDER)], []);
      const formalization = {
        ...state,
        predicates: [...state.predicates, ...withQuantity.predicates],
        quantities: withQuantity.quantities,
      };
      const text = JSON.stringify({ ...saved, formalization }, null, 2);
      writeFileSync(stateFile, text.replace(`"value": ${PLACEHOLDER}`, '"value": 6'));
      const exact = runCli("verify", source, "--no-lean");
      assert.equal(exact.status, 0, exact.stderr);
      writeFileSync(
        stateFile,
        text.replace(`"value": ${PLACEHOLDER}`, `"value": ${FRACTION_SOURCE}`),
      );
      const fraction = runCli("verify", source, "--no-lean");
      assert.notEqual(fraction.status, 0);
      assert.match(fraction.stderr, /「5.9999999999999999」は整数ではありません/);
    });
  });
});

describe("saved permissions and comparisons", () => {
  const formalization = comparedFormalization(
    ["Approved"],
    [],
    [rule("r1", [], "all", [lit("Approved")])],
  );
  const basis: PermissionBasis = { sourceDigest: "source-v1:abc", answers: [], formalization };
  const block = (comparison: Record<string, unknown> | null, quantities?: unknown[]) => ({
    version: 1,
    basisDigest: permissionBasisDigest(basis),
    predicates: [{ id: "L", label: "5 以下", ...(comparison === null ? {} : { comparison }) }],
    ...(quantities === undefined ? {} : { quantities }),
    permissions: [
      {
        id: "permission1",
        article: "第1条",
        source: "",
        when: [lit("L")],
        permits: lit("Approved"),
      },
    ],
  });
  const atMostFive = { quantity: "Fare", operator: "<=", value: 5 };

  it("uses a permission's own comparison only on a quantity it saved too", () => {
    assert.equal(savedPermissions(block(null), basis).kind, "usable");
    assert.deepEqual(savedPermissions(block(atMostFive), basis), {
      kind: "invalid",
      problems: ["述語 L の比較が、どこにもない量 Fare を使っています"],
    });
    const fare = { id: "Fare", label: "交通費", unit: "円" };
    assert.equal(savedPermissions(block(atMostFive, [fare]), basis).kind, "usable");
  });
});

const withComparison = (formalization: Formalization, value: number): Formalization => {
  const compared5 = comparedFormalization([], [compared("Over", ">", value)], []);
  return {
    ...formalization,
    predicates: [...formalization.predicates, ...compared5.predicates],
    quantities: compared5.quantities,
  };
};

const exactly = (text: string, value: string): string =>
  text.replace(`"value": ${PLACEHOLDER}`, `"value": ${value}`);

describe("the other readers of a saved file judge the value by its text", () => {
  it("the rewrite's counts", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-fraction-"));
    try {
      const file = path.join(dir, "a.書き直し案.tadashi.json");
      const text = "第1条 A。\n";
      const state = checkedState({ sourceDigest: sourceDigest(text) });
      if (state.formalization === null) throw new Error("the example has a formula");
      const savedState = {
        ...state,
        formalization: withComparison(state.formalization, PLACEHOLDER),
      };
      const saved = JSON.stringify(savedState, null, 2);
      writeFileSync(file, exactly(saved, "6"));
      assert.notEqual(await countsAfter(file, text), null);
      writeFileSync(file, exactly(saved, FRACTION_SOURCE));
      assert.equal(await countsAfter(file, text), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("the permissions step", async () => {
    const state = stateOf({ formalization: withComparison(stepFormalization, PLACEHOLDER) });
    const exact = await run("verify", state, {}, { text: exactly(textOf(state), "6") });
    assert.ok(exact.lines.includes(PERMISSIONS_HEADING));
    const fraction = await run(
      "verify",
      state,
      {},
      { text: exactly(textOf(state), FRACTION_SOURCE) },
    );
    assert.ok(!fraction.lines.includes(PERMISSIONS_HEADING));
  });
});

describe("each field of a comparison is read once", () => {
  it("the solver checks and searches the same values", () => {
    const reads = { count: 0 };
    const shifting = {
      predicate: "P",
      quantity: "X",
      operator: "=" as const,
      get value(): number {
        reads.count += 1;
        return reads.count === 1 ? 1 : 1.5;
      },
    };
    const assumption = { id: "a", description: "", literals: [lit("P"), lit("Q")] };
    assert.equal(findWitness([], assumption, [shifting, compared("Q", ">", 1, "X")]), null);
    assert.equal(reads.count, 1);
  });

  it("a predicate's comparison is taken once", () => {
    const reads = { count: 0 };
    const predicate = {
      id: "P",
      label: "p",
      get comparison() {
        reads.count += 1;
        return reads.count === 1 ? { quantity: "X", operator: ">" as const, value: 1 } : undefined;
      },
    };
    assert.deepEqual(comparisonOf(predicate), {
      predicate: "P",
      quantity: "X",
      operator: ">",
      value: 1,
    });
  });
});

describe("validation reports a malformed operator instead of using it", () => {
  const withOperator = (assumptions: Parameters<typeof comparedFormalization>[3]) => {
    const malformed = compared("Q", ">", 1);
    Reflect.set(malformed, "operator", "=>");
    return comparedFormalization([], [malformed], [], assumptions);
  };

  it("with no assumption and with one that uses it", () => {
    const message = "述語「Q」の比べ方「=>」は使えません";
    assert.deepEqual(validateFormalization(withOperator([])), [message]);
    assert.deepEqual(validateFormalization(withOperator([[lit("Q")]])), [message]);
  });
});
