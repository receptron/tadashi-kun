import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import type { Formalization } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import type { SpawnSyncReturns } from "node:child_process";
import { emptyState } from "../src/core/state.js";
import { caseNames, childFailure, parseRuns } from "../eval/run.js";
import { conflictLines, expectationSchema, scoreState, tally, verdictFor } from "../eval/score.js";

const conflict = { conflict: true, lines: ["第4条", "第5条"] };
const clean = { conflict: false, lines: [] };

describe("verdictFor", () => {
  it("counts a conflict holding every expected line as found", () => {
    assert.equal(verdictFor(conflict, [["第2条", "第4条", "第5条"]], []), "当たり");
    assert.equal(verdictFor(conflict, [["第1条"], ["第5条", "第4条"]], []), "当たり");
    assert.equal(verdictFor(conflict, [["第4条", "第5条"]], [["第4条", "第5条"]]), "当たり");
  });

  it("counts a question naming every expected line, when no conflict holds them", () => {
    assert.equal(verdictFor(conflict, [], [["第1条"], ["第5条", "第4条"]]), "質問で当たり");
    assert.equal(verdictFor(conflict, [["第1条"]], [["第4条", "第5条"]]), "質問で当たり");
    assert.equal(verdictFor(conflict, [], [["第4条"], ["第5条"]]), "見逃し");
  });

  it("tells a missed conflict from a different one", () => {
    assert.equal(verdictFor(conflict, [], []), "見逃し");
    assert.equal(verdictFor(conflict, [["第4条"], ["第5条"]], []), "別の矛盾");
  });

  it("counts any conflict in a clean document as a false alarm, whatever was asked", () => {
    assert.equal(verdictFor(clean, [], [["第4条", "第5条"]]), "当たり");
    assert.equal(verdictFor(clean, [["第1条"]], []), "誤検出");
  });
});

describe("tally", () => {
  it("counts every verdict, including those that never came up", () => {
    assert.deepEqual(tally(["当たり", "見逃し", "当たり", "質問で当たり"]), {
      当たり: 2,
      質問で当たり: 1,
      見逃し: 1,
      別の矛盾: 0,
      誤検出: 0,
    });
    assert.deepEqual(tally([]), { 当たり: 0, 質問で当たり: 0, 見逃し: 0, 別の矛盾: 0, 誤検出: 0 });
  });
});

const literal = (predicate: string, negated = false) => ({ predicate, negated });

// 第4条 says a trip without approval is not paid, 第5条 says a day trip is; 第3条 has no rule part in it.
const formalization: Formalization = {
  entity: "出張",
  predicates: [
    { id: "dayTrip", label: "日帰りである" },
    { id: "approved", label: "承認がある" },
    { id: "paid", label: "旅費を支給する" },
  ],
  rules: [
    {
      id: "rule4",
      article: "第4条",
      source: "",
      when: [literal("approved", true)],
      then: { kind: "all", literals: [literal("paid", true)] },
    },
    {
      id: "rule5",
      article: "第5条",
      source: "",
      when: [literal("dayTrip")],
      then: { kind: "all", literals: [literal("paid")] },
    },
  ],
  assumptions: [
    {
      id: "dayTripWithoutApproval",
      description: "",
      literals: [literal("dayTrip"), literal("approved", true)],
    },
  ],
  limitations: [],
};

// Two separate conflicts under two assumptions, and a rule in neither.
const twoConflicts: Formalization = {
  ...formalization,
  predicates: [
    ...formalization.predicates,
    { id: "near", label: "近距離である" },
    { id: "reported", label: "報告されている" },
  ],
  rules: [
    ...formalization.rules,
    {
      id: "rule7",
      article: "第7条",
      source: "",
      when: [literal("near")],
      then: { kind: "all", literals: [literal("reported")] },
    },
    {
      id: "rule8",
      article: "第8条",
      source: "",
      when: [literal("near")],
      then: { kind: "all", literals: [literal("reported", true)] },
    },
    {
      id: "rule9",
      article: "第9条",
      source: "",
      when: [literal("approved")],
      then: { kind: "all", literals: [literal("dayTrip", true)] },
    },
  ],
  assumptions: [
    ...formalization.assumptions,
    { id: "nearTrip", description: "", literals: [literal("near"), literal("dayTrip", true)] },
  ],
};

describe("conflictLines", () => {
  it("names the article of every rule in each conflict", () => {
    const found = conflictLines(formalization, analyze(formalization));
    assert.deepEqual(
      found.map((lines) => [...lines].sort()),
      [["第4条", "第5条"]],
    );
  });

  it("keeps each conflict's lines apart, and leaves out a rule in none", () => {
    const found = conflictLines(twoConflicts, analyze(twoConflicts)).map((lines) =>
      [...lines].sort(),
    );
    assert.deepEqual(found, [
      ["第4条", "第5条"],
      ["第7条", "第8条"],
    ]);
    assert.equal(verdictFor({ conflict: true, lines: ["第4条", "第8条"] }, found, []), "別の矛盾");
  });

  it("finds nothing when the rules agree", () => {
    const agreeing = { ...formalization, rules: formalization.rules.slice(1) };
    assert.deepEqual(conflictLines(agreeing, analyze(agreeing)), []);
  });
});

describe("scoreState", () => {
  const answer = (articles: string[]) => ({ questionId: "q1", articles, question: "", answer: "" });

  it("scores the saved formulas and counts the answered questions", () => {
    const agreeing = { ...formalization, rules: formalization.rules.slice(1) };
    const state = {
      ...emptyState("a.txt"),
      formalization: agreeing,
      answers: [answer(["第4条", "第5条"])],
    };
    assert.deepEqual(scoreState(conflict, state), { verdict: "質問で当たり", found: [], rules: 1 });
    assert.deepEqual(scoreState(conflict, { ...state, answers: [] }), {
      verdict: "見逃し",
      found: [],
      rules: 1,
    });
  });

  it("counts a question only when it alone names every expected line", () => {
    const agreeing = { ...formalization, rules: formalization.rules.slice(1) };
    const split = [answer(["第4条"]), { ...answer(["第5条"]), questionId: "q2" }];
    const state = { ...emptyState("a.txt"), formalization: agreeing, answers: split };
    assert.equal(scoreState(conflict, state)?.verdict, "見逃し");
    const second = { ...answer(["第4条", "第5条"]), questionId: "q2" };
    const answers = [answer(["第4条"]), second];
    assert.equal(scoreState(conflict, { ...state, answers })?.verdict, "質問で当たり");
    const wider = answer(["第3条", "第4条", "第5条"]);
    const earlier = [wider, { ...answer(["第4条"]), questionId: "q2" }];
    assert.equal(scoreState(conflict, { ...state, answers: earlier })?.verdict, "質問で当たり");
  });

  it("finds the conflict the saved formulas hold", () => {
    const state = { ...emptyState("a.txt"), formalization };
    assert.equal(scoreState(conflict, state)?.verdict, "当たり");
    assert.equal(scoreState(clean, state)?.verdict, "誤検出");
  });

  it("gives nothing to score when no formulas were saved", () => {
    assert.equal(scoreState(conflict, emptyState("a.txt")), null);
  });
});

describe("parseRuns", () => {
  it("takes a whole number from 1 to the limit", () => {
    assert.equal(parseRuns("1"), 1);
    assert.equal(parseRuns("100"), 100);
  });

  it("refuses anything else before any run is paid for", () => {
    ["0", "101", "2.5", "2oops", "", "-1", " 2", "1e1"].forEach((text) =>
      assert.throws(() => parseRuns(text), /--runs/, JSON.stringify(text)),
    );
  });
});

const child = (overrides: Partial<SpawnSyncReturns<string>>): SpawnSyncReturns<string> => ({
  pid: 1,
  output: [],
  stdout: "",
  stderr: "",
  status: 0,
  signal: null,
  ...overrides,
});

describe("childFailure", () => {
  it("accepts a check that ended with or without a conflict", () => {
    assert.equal(childFailure(child({ status: 0 })), null);
    assert.equal(childFailure(child({ status: 1 })), null);
  });

  it("puts a spawn error first, even when the child exited 0", () => {
    const timedOut = child({
      status: 0,
      error: new Error("spawnSync node ETIMEDOUT"),
      stdout: "進んでいます",
    });
    assert.equal(childFailure(timedOut), "spawnSync node ETIMEDOUT");
  });

  it("names the exit code, the signal and the last line said", () => {
    assert.equal(
      childFailure(child({ status: 2, stderr: "前置き\nエラー: 読めません\n" })),
      "終了値 2、エラー: 読めません",
    );
    assert.equal(childFailure(child({ status: null, signal: "SIGKILL" })), "終了値 null、SIGKILL");
  });
});

describe("expectationSchema", () => {
  it("needs lines exactly when a conflict is expected", () => {
    assert.ok(expectationSchema.safeParse(conflict).success);
    assert.ok(expectationSchema.safeParse(clean).success);
    assert.equal(expectationSchema.safeParse({ conflict: true, lines: [] }).success, false);
    assert.equal(expectationSchema.safeParse({ conflict: false, lines: ["第1条"] }).success, false);
    assert.equal(expectationSchema.safeParse({ conflict: true, line: ["第1条"] }).success, false);
  });
});

const CASES = path.join(import.meta.dirname, "..", "eval", "cases");

describe("the evaluation cases", () => {
  it("each has an expectation naming lines the document has", () => {
    const names = caseNames();
    assert.ok(names.length > 0);
    names.forEach((name) => {
      const labels = splitArticles(readFileSync(path.join(CASES, `${name}.txt`), "utf8")).map(
        (a) => a.label,
      );
      const expectation = expectationSchema.parse(
        JSON.parse(readFileSync(path.join(CASES, `${name}.expect.json`), "utf8")),
      );
      expectation.lines.forEach((line) => assert.ok(labels.includes(line), `${name}: ${line}`));
    });
  });
});
