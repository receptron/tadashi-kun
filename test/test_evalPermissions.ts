import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { PERMISSION_LIMITS } from "../src/core/permissionClashes.js";
import type { Formalization, Permission } from "../src/core/schema.js";
import type { State } from "../src/core/state.js";
import {
  caseNames,
  checkArgs,
  describeOutcome,
  summaryOf,
  type Case,
  type Outcome,
  type PermissionOutcome,
} from "../eval/run.js";
import {
  expectationSchema,
  permissionVerdictFor,
  scorePermissions,
  tallyPermissions,
  type PermissionsExpectation,
} from "../eval/score.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { formalization, mayWorkRemotely, stateOf, withBlock } from "./permissionsStepFakes.js";

const CASES = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "eval", "cases");
// The permission's article comes first: only a marker on it can explain a miss.
const clash = { clash: true, lines: ["第2条", "第1条"] };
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

  it("puts the permission's article first in every bundled clash", () => {
    caseNames().forEach((name) => {
      const expected = expectationSchema.parse(
        JSON.parse(readFileSync(path.join(CASES, `${name}.expect.json`), "utf8")),
      ).permissions;
      if (expected?.clash !== true) return;
      const text = readFileSync(path.join(CASES, `${name}.txt`), "utf8");
      const first = text.split(/\r?\n/u).find((line) => line.startsWith(`${expected.lines[0]} `));
      assert.match(first ?? "", /(?:てもよい|なくてよい)。$/u, name);
    });
  });
});

const none = { kept: [], setAside: [] };
const read = (kept: string[], setAside: string[]) => ({ kept, setAside });

describe("permissionVerdictFor", () => {
  it("counts a clash holding every expected line as found, in any order", () => {
    assert.equal(permissionVerdictFor(clash, [["第1条", "第3条", "第2条"]], none), "当たり");
    const marked = read([], ["第2条"]);
    assert.equal(permissionVerdictFor(clash, [["第3条"], ["第1条", "第2条"]], marked), "当たり");
  });

  it("tells a missed clash from a different one", () => {
    assert.equal(permissionVerdictFor(clash, [], none), "見逃し");
    assert.equal(permissionVerdictFor(clash, [["第2条", "第3条"]], none), "別のぶつかり");
  });

  it("says when the expected permission was set aside, so it was never searched", () => {
    assert.equal(permissionVerdictFor(clash, [], read([], ["第2条"])), "表せなかった");
    const other = read(["第3条"], ["第2条"]);
    assert.equal(permissionVerdictFor(clash, [["第2条", "第3条"]], other), "表せなかった");
  });

  it("does not let a marker on the rule's article or on another permission explain a miss", () => {
    assert.equal(permissionVerdictFor(clash, [], read(["第2条"], ["第1条"])), "見逃し");
    assert.equal(permissionVerdictFor(clash, [], read(["第2条"], ["第3条"])), "見逃し");
    const otherHit = read(["第2条", "第3条"], ["第1条"]);
    assert.equal(permissionVerdictFor(clash, [["第3条", "第1条"]], otherHit), "別のぶつかり");
  });

  it("calls a marker ambiguous when the expected article holds another permission too", () => {
    assert.equal(permissionVerdictFor(clash, [], read(["第2条"], ["第2条"])), "あいまい");
    assert.equal(permissionVerdictFor(clash, [], read([], ["第2条", "第2条"])), "あいまい");
  });

  it("counts any clash where none is expected as a false alarm, set aside or not", () => {
    assert.equal(permissionVerdictFor(noClash, [], read([], ["第2条"])), "当たり");
    assert.equal(permissionVerdictFor(noClash, [["第1条", "第2条"]], none), "誤検出");
  });

  it("tallies every verdict, including those that never came up", () => {
    assert.deepEqual(tallyPermissions(["当たり", "表せなかった", "当たり"]), {
      当たり: 2,
      見逃し: 0,
      誤検出: 0,
      別のぶつかり: 0,
      表せなかった: 1,
      あいまい: 0,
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
      undecided: false,
    });
    assert.equal(verdictOf(noClash, state), "誤検出");
  });

  it("finds nothing where no rule stands against the permission", () => {
    const state = saving(stateOf({ formalization: { ...banning, rules: [] } }));
    assert.deepEqual(scorePermissions(noClash, state), {
      verdict: "当たり",
      found: [],
      setAside: [],
      undecided: false,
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
      undecided: false,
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

const permissionOutcome = (
  verdict: PermissionOutcome["verdict"],
  more: Partial<PermissionOutcome> = {},
): PermissionOutcome => ({
  verdict,
  found: [],
  setAside: [],
  undecided: false,
  detail: "",
  ...more,
});

describe("the printed permission verdicts", () => {
  it("adds a permission line under a case that expects permissions", () => {
    const found = outcome(permissionOutcome("当たり", { found: [["第3条", "第2条"]] }));
    assert.equal(
      describeOutcome(found),
      "許可-比較（1 回目）: 当たり: 式 3 個 \n  許可: 当たり: ぶつかり 1 件 [第3条・第2条]",
    );
    const setAside = outcome(permissionOutcome("表せなかった", { setAside: ["第3条"] }));
    assert.equal(
      describeOutcome(setAside).split("\n")[1],
      "  許可: 表せなかった: ぶつかり 0 件 表せなかった許可 第3条",
    );
    const failed = outcome(permissionOutcome("失敗", { detail: "使えません" }));
    assert.equal(describeOutcome(failed).split("\n")[1], "  許可: 失敗: 使えません");
  });

  it("warns when check could not search every scene, without changing the verdict", () => {
    const undecided = outcome(permissionOutcome("当たり", { undecided: true }));
    assert.equal(
      describeOutcome(undecided).split("\n")[1],
      "  許可: 当たり: ぶつかり 0 件 （注意: 調べきれなかった場面があります）",
    );
    assert.equal(summaryOf([undecided]).split("\n")[1]?.startsWith("許可の合計: 当たり 1"), true);
  });

  it("totals the permission verdicts on their own line, only when some case had them", () => {
    const scored = (verdict: PermissionOutcome["verdict"]) => outcome(permissionOutcome(verdict));
    const outcomes = [scored("当たり"), scored("表せなかった"), scored("あいまい"), scored("失敗")];
    assert.deepEqual(summaryOf([...outcomes, outcome()]).split("\n"), [
      "合計: 当たり 5、質問で当たり 0、見逃し 0、別の矛盾 0、誤検出 0、失敗 0",
      "許可の合計: 当たり 1、見逃し 0、誤検出 0、別のぶつかり 0、表せなかった 1、あいまい 1、失敗 1",
    ]);
    assert.equal(summaryOf([outcome()]).split("\n").length, 1);
  });
});

const dayIds = (count: number): string[] =>
  Array.from({ length: count }, (__, index) => `Day${index}`);
const onEachDay = (ids: readonly string[]): Permission[] =>
  ids.map((id, index) => ({ ...mayWorkRemotely, id: `permission${index + 2}`, when: [lit(id)] }));
const undecidedOf = (state: State): boolean | string => {
  const scored = scorePermissions(clash, state);
  return "verdict" in scored ? scored.undecided : scored.failure;
};

describe("scorePermissions on a search it could not finish", () => {
  it("warns once the permissions pass the scene limit, and still scores what it found", () => {
    const ids = dayIds(PERMISSION_LIMITS.scenes + 1);
    const wide = formalizationOf(["Remote", "Training", ...ids], banning.rules);
    const state = withBlock(stateOf({ formalization: wide }), {
      predicates: [],
      permissions: onEachDay(ids),
    });
    const scored = scorePermissions(clash, state);
    assert.ok("verdict" in scored);
    assert.equal(scored.undecided, true);
    assert.equal(scored.verdict, "当たり");
    assert.equal(verdictOf(noClash, state), "誤検出");
  });

  it("warns when the rules already contradict every assumption, so no scene could be examined", () => {
    const alwaysIn = rule("rule2", [lit("Training")], "all", [lit("Remote")]);
    const contradicted = formalizationOf(
      ["Remote", "Training"],
      [...banning.rules, { ...alwaysIn, article: "第3条" }],
      [[lit("Training")]],
    );
    const state = saving(stateOf({ formalization: contradicted }));
    assert.equal(undecidedOf(state), true);
    const examinable = formalizationOf(["Remote", "Training"], contradicted.rules, [
      [lit("Training")],
      [lit("Training", true)],
    ]);
    assert.equal(undecidedOf(saving(stateOf({ formalization: examinable }))), false);
  });

  it("warns when a permission applies only where the rules already contradict each other", () => {
    const alwaysIn = rule("rule2", [lit("Training")], "all", [lit("Remote")]);
    const rules = [...banning.rules, { ...alwaysIn, article: "第3条" }];
    const split = formalizationOf(["Remote", "Training"], rules, [
      [lit("Training")],
      [lit("Training", true)],
    ]);
    const inTraining = { ...mayWorkRemotely, when: [lit("Training")] };
    const state = withBlock(stateOf({ formalization: split }), {
      predicates: [],
      permissions: [inTraining],
    });
    assert.equal(undecidedOf(state), true);
    assert.equal(undecidedOf(saving(stateOf({ formalization: split }))), false);
  });
});
