import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Article } from "../src/core/articles.js";
import { readingSplits, type ArticleSplit } from "../src/core/readingSplits.js";
import { redoCheck, redoCheckLines, writtenInLine } from "../src/core/redoCheck.js";
import type { Formalization, Literal, Rule } from "../src/core/schema.js";
import { lit } from "./helpers.js";

const ARTICLES: Article[] = [
  { label: "第1条", text: "出張する場合は、事前に申請する。" },
  { label: "第2条", text: "日帰りの出張は、申請を要しない。" },
];

const LABELS = { Trip: "出張する", Apply: "事前に申請する", DayTrip: "日帰りである" };

const reading = (rules: Rule[], labels: Record<string, string> = LABELS): Formalization => ({
  entity: "出張",
  predicates: Object.entries(labels).map(([id, label]) => ({ id, label })),
  rules,
  assumptions: [],
  limitations: [],
});

const ruleOf = (id: string, article: string, when: Literal[], then: Literal[], source = "s") => ({
  id,
  article,
  source,
  when,
  then: { kind: "all" as const, literals: then },
});

const FIRST = reading([
  ruleOf("rule1", "第1条", [lit("Trip")], [lit("Apply")]),
  ruleOf("rule2", "第2条", [lit("DayTrip")], [lit("Apply", true)]),
]);
const OTHER = reading([
  ruleOf("rule1", "第1条", [lit("Trip")], [lit("Apply")]),
  ruleOf("rule2", "第2条", [lit("DayTrip")], [lit("Apply")]),
]);

const splitOf = (readings: Formalization[], articles: Article[], at = 0): ArticleSplit => {
  const split = readingSplits(readings, articles)[at];
  if (split === undefined) throw new Error("the fixture must split");
  return split;
};

const CHOICE = { named: "第2条", split: splitOf([FIRST, OTHER], ARTICLES), chosen: OTHER };

describe("redoCheck: one article", () => {
  it("finds nothing when the redo reads as the chosen reading", () => {
    assert.deepEqual(redoCheck(OTHER, [CHOICE], ARTICLES), { differs: [], unplaced: [] });
  });

  it("finds a redo that went back to the first reading", () => {
    assert.deepEqual(redoCheck(FIRST, [CHOICE], ARTICLES), { differs: ["第2条"], unplaced: [] });
  });

  it("compares as the readings were: renamed ids and spaced descriptions still agree", () => {
    const renamed = reading(
      [ruleOf("a", "第1条", [lit("T")], [lit("A")]), ruleOf("b", "第2条", [lit("D")], [lit("A")])],
      { T: " 出張する", A: "事前に申請する ", D: "日帰りである" },
    );
    assert.deepEqual(redoCheck(renamed, [CHOICE], ARTICLES).differs, []);
  });

  it("finds a redo with another subject", () => {
    assert.deepEqual(redoCheck({ ...OTHER, entity: "研修" }, [CHOICE], ARTICLES).differs, [
      "第2条",
    ]);
  });

  it("looks only at the answered article", () => {
    const elsewhere = reading([
      ruleOf("rule1", "第1条", [lit("Trip")], [lit("Apply", true)]),
      ruleOf("rule2", "第2条", [lit("DayTrip")], [lit("Apply")]),
    ]);
    assert.deepEqual(redoCheck(elsewhere, [CHOICE], ARTICLES).differs, []);
  });

  it("finds a redo with no rule for the article", () => {
    const dropped = reading([ruleOf("rule1", "第1条", [lit("Trip")], [lit("Apply")])]);
    assert.deepEqual(redoCheck(dropped, [CHOICE], ARTICLES).differs, ["第2条"]);
  });

  it("finds nothing with nothing chosen", () => {
    assert.deepEqual(redoCheck(FIRST, [], ARTICLES), { differs: [], unplaced: [] });
  });
});

describe("redoCheck: one number on two lines", () => {
  const LINES: Article[] = [
    { label: "第1条", text: "出張する場合は、事前に申請する。" },
    { label: "第1条", text: "日帰りの出張は、申請を要しない。" },
  ];
  const [one, two] = LINES.map((line) => line.text);
  const placed = (secondApply: Literal, firstSource = one, secondSource = two) =>
    reading([
      ruleOf("r1", "第1条", [lit("Trip")], [lit("Apply")], firstSource),
      ruleOf("r2", "第1条", [lit("DayTrip")], [secondApply], secondSource),
    ]);
  const first = placed(lit("Apply", true));
  const other = placed(lit("Apply"));
  const choice = {
    named: "第1条（2つ目の第1条）",
    split: splitOf([first, other], LINES),
    chosen: other,
  };

  it("checks the line that split", () => {
    assert.deepEqual(choice.split.place, { kind: "line", index: 1 });
    assert.deepEqual(redoCheck(other, [choice], LINES).differs, []);
    assert.deepEqual(redoCheck(first, [choice], LINES).differs, ["第1条（2つ目の第1条）"]);
  });

  it("does not count a change on the other line against this one", () => {
    const otherLine = reading([
      ruleOf("r1", "第1条", [lit("Trip")], [lit("Apply", true)], one),
      ruleOf("r2", "第1条", [lit("DayTrip")], [lit("Apply")], two),
    ]);
    assert.deepEqual(redoCheck(otherLine, [choice], LINES).differs, []);
  });

  it("does not take the other line's agreement for this one's", () => {
    const swapped = reading([
      ruleOf("r1", "第1条", [lit("Trip")], [lit("Apply")], two),
      ruleOf("r2", "第1条", [lit("DayTrip")], [lit("Apply", true)], one),
    ]);
    assert.deepEqual(redoCheck(swapped, [choice], LINES).differs, ["第1条（2つ目の第1条）"]);
  });

  it("says it cannot tell when the redo leaves the line open, rather than agreeing", () => {
    const open = placed(lit("Apply"), "?", "?");
    assert.deepEqual(redoCheck(open, [choice], LINES), {
      differs: [],
      unplaced: ["第1条（2つ目の第1条）"],
    });
  });
});

describe("redoCheckLines and writtenInLine", () => {
  it("says nothing when every chosen article agrees", () => {
    assert.deepEqual(redoCheckLines({ differs: [], unplaced: [] }), []);
  });

  it("names the articles that differ and those it cannot tell", () => {
    const [differs, unplaced] = redoCheckLines({
      differs: ["第2条", "第3条"],
      unplaced: ["第1条"],
    });
    assert.match(differs ?? "", /第2条・第3条で選んだ読み方と合いません/);
    assert.match(unplaced ?? "", /第1条のどの行の式か決められない/);
  });

  it("names written answers as not compared", () => {
    assert.match(
      writtenInLine(["第2条"]),
      /^読み比べ: 第2条は自分で書いた答えなので、読み直した式と比べていません。$/,
    );
  });
});
