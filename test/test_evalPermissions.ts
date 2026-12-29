import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Formalization } from "../src/core/schema.js";
import type { State } from "../src/core/state.js";
import {
  caseNames,
  checkArgs,
  describeOutcome,
  summaryOf,
  type Case,
  type Outcome,
} from "../eval/run.js";
import {
  expectationSchema,
  permissionVerdictFor,
  scorePermissions,
  tallyPermissions,
  type PermissionsExpectation,
} from "../eval/score.js";
import { lit, rule } from "./helpers.js";
import { formalization, mayWorkRemotely, stateOf, withBlock } from "./permissionsStepFakes.js";

const CASES = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "eval", "cases");
const clash = { clash: true, lines: ["第1条", "第2条"] };
const noClash = { clash: false, lines: [] };
const plain = { conflict: false, lines: [] };

describe("the permissions expectation", () => {
  it("takes a clash with its lines, no clash without, or no field at all", () => {
    assert.ok(expectationSchema.safeParse({ ...plain, permissions: clash }).success);
    assert.ok(expectationSchema.safeParse({ ...plain, permissions: noClash }).success);
    assert.ok(expectationSchema.safeParse(plain).success);
  });

  it("refuses a clash without lines, lines without a clash, and anything else", () => {
    const refused = [
      { clash: true, lines: [] },
      { clash: false, lines: ["第1条"] },
      { clash: true, lines: [""] },
      { ...clash, note: "" },
      { lines: [] },
      null,
    ];
    refused.forEach((permissions) =>
      assert.equal(
        expectationSchema.safeParse({ ...plain, permissions }).success,
        false,
        JSON.stringify(permissions),
      ),
    );
  });

  it("reads every case in eval/cases, and some of them expect permissions", () => {
    const loaded = caseNames().map((name) =>
      expectationSchema.parse(
        JSON.parse(readFileSync(path.join(CASES, `${name}.expect.json`), "utf8")),
      ),
    );
    assert.ok(loaded.some((expectation) => expectation.permissions?.clash === true));
    assert.ok(loaded.some((expectation) => expectation.permissions?.clash === false));
  });
});

describe("permissionVerdictFor", () => {
  it("counts a clash holding every expected line as found", () => {
    assert.equal(permissionVerdictFor(clash, [["第2条", "第1条", "第3条"]], []), "当たり");
    assert.equal(permissionVerdictFor(clash, [["第3条"], ["第1条", "第2条"]], ["第2条"]), "当たり");
  });

  it("tells a missed clash from a different one", () => {
    assert.equal(permissionVerdictFor(clash, [], []), "見逃し");
    assert.equal(permissionVerdictFor(clash, [["第2条", "第3条"]], []), "別のぶつかり");
  });

  it("says when an expected permission was set aside, so it was never searched", () => {
    assert.equal(permissionVerdictFor(clash, [], ["第2条"]), "表せなかった");
    assert.equal(permissionVerdictFor(clash, [["第2条", "第3条"]], ["第1条"]), "表せなかった");
    assert.equal(permissionVerdictFor(clash, [], ["第5条"]), "見逃し");
  });

  it("counts any clash where none is expected as a false alarm, set aside or not", () => {
    assert.equal(permissionVerdictFor(noClash, [], ["第2条"]), "当たり");
    assert.equal(permissionVerdictFor(noClash, [["第1条", "第2条"]], []), "誤検出");
  });

  it("tallies every verdict, including those that never came up", () => {
    assert.deepEqual(tallyPermissions(["当たり", "表せなかった", "当たり"]), {
      当たり: 2,
      見逃し: 0,
      誤検出: 0,
      別のぶつかり: 0,
      表せなかった: 1,
    });
  });
});

// 第1条 forbids working remotely in training; mayWorkRemotely (第2条) allows it.
const banning: Formalization = {
  ...formalization,
  rules: [{ ...rule("rule1", [lit("Training")], "all", [lit("Remote", true)]), article: "第1条" }],
};
const saving = (state: State) =>
  withBlock(state, { predicates: [], permissions: [mayWorkRemotely] });
const verdictOf = (expected: PermissionsExpectation, state: State): string => {
  const scored = scorePermissions(expected, state);
  return "verdict" in scored ? scored.verdict : scored.failure;
};

describe("scorePermissions", () => {
  it("searches the saved permissions as check does", () => {
    const state = saving(stateOf({ formalization: banning }));
    assert.deepEqual(scorePermissions(clash, state), {
      verdict: "当たり",
      found: [["第2条", "第1条"]],
      setAside: [],
    });
    assert.equal(verdictOf(noClash, state), "誤検出");
  });

  it("finds nothing where no rule stands against the permission", () => {
    const state = saving(stateOf({ formalization: { ...banning, rules: [] } }));
    assert.deepEqual(scorePermissions(noClash, state), {
      verdict: "当たり",
      found: [],
      setAside: [],
    });
    assert.equal(verdictOf(clash, state), "見逃し");
  });

  it("names a permission the reading set aside", () => {
    const marker = { article: "第2条", source: mayWorkRemotely.source, reason: "表せない" };
    const state = withBlock(stateOf({ formalization: banning }), {
      predicates: [],
      permissions: [],
      unrepresented: [marker],
    });
    assert.deepEqual(scorePermissions(clash, state), {
      verdict: "表せなかった",
      found: [],
      setAside: ["第2条"],
    });
  });

  it("fails without formulas, or without permissions it can use", () => {
    assert.equal(verdictOf(clash, stateOf({ formalization: null })), "論理式が保存されていません");
    assert.equal(
      verdictOf(clash, stateOf({ formalization: banning })),
      "保存した許可を使えません（absent）",
    );
    const answered = { questionId: "q1", articles: ["第1条"], question: "", answer: "" };
    const saved = saving(stateOf({ formalization: banning }));
    assert.equal(
      verdictOf(clash, { ...saved, answers: [answered] }),
      "保存した許可を使えません（stale）",
    );
  });
});

const caseOf = (expectation: Case["expectation"]): Case => ({
  name: "例",
  document: path.join(CASES, "例.txt"),
  expectation,
});

describe("checkArgs", () => {
  it("asks check for permissions only when the case expects them", () => {
    const flagged = (expectation: Case["expectation"]): boolean =>
      checkArgs(caseOf(expectation), "claude", undefined).includes("--permissions");
    assert.ok(flagged({ ...plain, permissions: clash }));
    assert.ok(flagged({ ...plain, permissions: noClash }));
    assert.ok(!flagged(plain));
    assert.ok(!flagged({ conflict: true, lines: ["第1条"] }));
  });
});

const outcome = (permissions?: Outcome["permissions"]): Outcome => ({
  name: "許可-比較",
  run: 1,
  verdict: "当たり",
  found: [],
  rules: 3,
  detail: "",
  ...(permissions === undefined ? {} : { permissions }),
});

describe("the printed permission verdicts", () => {
  it("adds a permission line under a case that expects permissions", () => {
    const found = outcome({
      verdict: "当たり",
      found: [["第3条", "第2条"]],
      setAside: [],
      detail: "",
    });
    assert.equal(
      describeOutcome(found),
      "許可-比較（1 回目）: 当たり: 式 3 個 \n  許可: 当たり: ぶつかり 1 件 [第3条・第2条]",
    );
    const setAside = outcome({
      verdict: "表せなかった",
      found: [],
      setAside: ["第3条"],
      detail: "",
    });
    assert.equal(
      describeOutcome(setAside).split("\n")[1],
      "  許可: 表せなかった: ぶつかり 0 件 表せなかった許可 第3条",
    );
    const failed = outcome({ verdict: "失敗", found: [], setAside: [], detail: "使えません" });
    assert.equal(describeOutcome(failed).split("\n")[1], "  許可: 失敗: 使えません");
  });

  it("totals the permission verdicts on their own line, only when some case had them", () => {
    const scored = (verdict: "当たり" | "表せなかった" | "失敗") =>
      outcome({ verdict, found: [], setAside: [], detail: "" });
    const lines = summaryOf([scored("当たり"), scored("表せなかった"), scored("失敗"), outcome()]);
    assert.deepEqual(lines.split("\n"), [
      "合計: 当たり 4、質問で当たり 0、見逃し 0、別の矛盾 0、誤検出 0、失敗 0",
      "許可の合計: 当たり 1、見逃し 0、誤検出 0、別のぶつかり 0、表せなかった 1、失敗 1",
    ]);
    assert.equal(summaryOf([outcome()]).split("\n").length, 1);
  });
});
