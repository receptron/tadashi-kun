import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Article } from "../src/core/articles.js";
import {
  MAX_TABLE_VARIABLES,
  readingSplits,
  type ArticleSplit,
} from "../src/core/readingSplits.js";
import {
  redoCheck,
  redoCheckLines,
  writtenInLine,
  type ChosenSplit,
} from "../src/core/redoCheck.js";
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

const choiceOf = (
  readings: Formalization[],
  articles: Article[],
  named: string,
  group = 1,
  at = 0,
): ChosenSplit => {
  const split = splitOf(readings, articles, at);
  return { named, split, members: split.groups[group]?.members ?? [] };
};

const PAIR = [FIRST, OTHER];
const CHOICE = choiceOf(PAIR, ARTICLES, "第2条");

describe("redoCheck: one article", () => {
  it("finds nothing when the redo reads as the chosen reading", () => {
    assert.deepEqual(redoCheck(OTHER, [CHOICE], PAIR, ARTICLES), { differs: [], unplaced: [] });
  });

  it("finds a redo that went back to the first reading", () => {
    assert.deepEqual(redoCheck(FIRST, [CHOICE], PAIR, ARTICLES), {
      differs: ["第2条"],
      unplaced: [],
    });
  });

  it("compares as the readings were: renamed ids and spaced descriptions still agree", () => {
    const renamed = reading(
      [ruleOf("a", "第1条", [lit("T")], [lit("A")]), ruleOf("b", "第2条", [lit("D")], [lit("A")])],
      { T: " 出張する", A: "事前に申請する ", D: "日帰りである" },
    );
    assert.deepEqual(redoCheck(renamed, [CHOICE], PAIR, ARTICLES).differs, []);
  });

  it("finds a redo with another subject", () => {
    assert.deepEqual(redoCheck({ ...OTHER, entity: "研修" }, [CHOICE], PAIR, ARTICLES).differs, [
      "第2条",
    ]);
  });

  it("looks only at the answered article", () => {
    const elsewhere = reading([
      ruleOf("rule1", "第1条", [lit("Trip")], [lit("Apply", true)]),
      ruleOf("rule2", "第2条", [lit("DayTrip")], [lit("Apply")]),
    ]);
    assert.deepEqual(redoCheck(elsewhere, [CHOICE], PAIR, ARTICLES).differs, []);
  });

  it("finds a redo with no rule for the article", () => {
    const dropped = reading([ruleOf("rule1", "第1条", [lit("Trip")], [lit("Apply")])]);
    assert.deepEqual(redoCheck(dropped, [CHOICE], PAIR, ARTICLES).differs, ["第2条"]);
  });

  it("finds nothing with nothing chosen", () => {
    assert.deepEqual(redoCheck(FIRST, [], PAIR, ARTICLES), { differs: [], unplaced: [] });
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
  const choice = choiceOf([first, other], LINES, "第1条（2つ目の第1条）");

  it("checks the line that split", () => {
    assert.deepEqual(choice.split.place, { kind: "line", index: 1 });
    assert.deepEqual(redoCheck(other, [choice], [first, other], LINES).differs, []);
    assert.deepEqual(redoCheck(first, [choice], [first, other], LINES).differs, [
      "第1条（2つ目の第1条）",
    ]);
  });

  it("does not count a change on the other line against this one", () => {
    const otherLine = reading([
      ruleOf("r1", "第1条", [lit("Trip")], [lit("Apply", true)], one),
      ruleOf("r2", "第1条", [lit("DayTrip")], [lit("Apply")], two),
    ]);
    assert.deepEqual(redoCheck(otherLine, [choice], [first, other], LINES).differs, []);
  });

  it("does not take the other line's agreement for this one's", () => {
    const swapped = reading([
      ruleOf("r1", "第1条", [lit("Trip")], [lit("Apply")], two),
      ruleOf("r2", "第1条", [lit("DayTrip")], [lit("Apply", true)], one),
    ]);
    assert.deepEqual(redoCheck(swapped, [choice], [first, other], LINES).differs, [
      "第1条（2つ目の第1条）",
    ]);
  });

  it("says it cannot tell when the redo leaves the line open, rather than agreeing", () => {
    const open = placed(lit("Apply"), "?", "?");
    assert.deepEqual(redoCheck(open, [choice], [first, other], LINES), {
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

describe("redoCheck: the whole chosen group", () => {
  const ONE: Article[] = [{ label: "第1条", text: "申請する。" }];
  const always = (entity: string, rules: Rule[]): Formalization => ({
    ...reading(rules, { P: "申請する" }),
    entity,
  });
  const unconditional = always("会社", [ruleOf("r", "第1条", [], [lit("P")])]);
  const none = always("会社", []);
  const employeeSelf = always("従業員", [ruleOf("r", "第1条", [lit("P")], [lit("P")])]);
  const companySelf = always("会社", [ruleOf("r", "第1条", [lit("P")], [lit("P")])]);

  it("reports a redo that agrees with one member of the group but not another, in either order", () => {
    [
      [unconditional, none, employeeSelf],
      [unconditional, employeeSelf, none],
    ].forEach((readings) => {
      const choice = choiceOf(readings, ONE, "第1条");
      assert.deepEqual(choice.members, [1, 2]);
      assert.deepEqual(redoCheck(companySelf, [choice], readings, ONE).differs, ["第1条"]);
      assert.deepEqual(redoCheck(employeeSelf, [choice], readings, ONE).differs, []);
    });
  });

  it("checks a choice of the first reading as well", () => {
    const choice = choiceOf(PAIR, ARTICLES, "第2条", 0);
    assert.deepEqual(redoCheck(FIRST, [choice], PAIR, ARTICLES).differs, []);
    assert.deepEqual(redoCheck(OTHER, [choice], PAIR, ARTICLES).differs, ["第2条"]);
  });
});

describe("redoCheck: compared the way the question was", () => {
  const ONE: Article[] = [{ label: "第1条", text: "申請する。" }];
  const many = Array.from({ length: MAX_TABLE_VARIABLES }, (__unused, index) => `A${index}`);
  const labels = Object.fromEntries([...many, "P"].map((id) => [id, `性質${id}`]));
  const allOf = reading([ruleOf("r", "第1条", [], [lit("P")])], labels);
  const anyOf = reading(
    [{ ...ruleOf("r", "第1条", [], [lit("P")]), then: { kind: "any", literals: [lit("P")] } }],
    labels,
  );
  const wide = reading(
    [
      ruleOf(
        "r",
        "第1条",
        many.map((id) => lit(id)),
        [lit("P")],
      ),
    ],
    labels,
  );

  it("keeps comparing as written when the question was, even for a pair a table would fit", () => {
    const readings = [allOf, anyOf, wide];
    const choice = choiceOf(readings, ONE, "第1条", 1);
    assert.equal(choice.split.written, true);
    assert.deepEqual(choice.split.groups.length, 3);
    assert.deepEqual(redoCheck(allOf, [choice], readings, ONE).differs, ["第1条"]);
    assert.deepEqual(redoCheck(anyOf, [choice], readings, ONE).differs, []);
  });
});

describe("redoCheck: several rules on one line", () => {
  const ONE: Article[] = [{ label: "第1条", text: "申請し、届け出る。" }];
  const LABELS3 = { P: "申請する", Q: "届け出る", R: "報告する" };
  const holding = (...ids: string[]): Formalization =>
    reading(
      ids.map((id, index) => ruleOf(`r${index}`, "第1条", [], [lit(id)])),
      LABELS3,
    );
  const readings = [holding("P"), holding("P", "Q")];
  const choice = choiceOf(readings, ONE, "第1条");

  it("takes every rule of the line together, in any order", () => {
    assert.deepEqual(choice.members, [1]);
    assert.deepEqual(redoCheck(holding("Q", "P"), [choice], readings, ONE).differs, []);
  });

  it("reports a redo that drops or replaces one of the line's rules", () => {
    assert.deepEqual(redoCheck(holding("P", "R"), [choice], readings, ONE).differs, ["第1条"]);
    assert.deepEqual(redoCheck(holding("P"), [choice], readings, ONE).differs, ["第1条"]);
  });
});
