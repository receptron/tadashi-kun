import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import type { Formalization } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { caseNames } from "../eval/run.js";
import { conflictLines, expectationSchema, tally, verdictFor } from "../eval/score.js";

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

describe("conflictLines", () => {
  it("names the article of every rule in each conflict", () => {
    const found = conflictLines(formalization, analyze(formalization));
    assert.ok(
      found.some((lines) => lines.includes("第4条") && lines.includes("第5条")),
      JSON.stringify(found),
    );
  });

  it("finds nothing when the rules agree", () => {
    const agreeing = { ...formalization, rules: formalization.rules.slice(1) };
    assert.deepEqual(conflictLines(agreeing, analyze(agreeing)), []);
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
