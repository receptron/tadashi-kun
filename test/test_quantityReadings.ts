import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Article } from "../src/core/articles.js";
import { describeAnalysis } from "../src/core/explain.js";
import { readBackPlan } from "../src/core/readBack.js";
import { readBackPayload, readBackPreview } from "../src/core/readBackPrompt.js";
import { chosenReading, splitQuestion } from "../src/core/readingQuestions.js";
import { MAX_TABLE_VARIABLES, readingSplits } from "../src/core/readingSplits.js";
import { redoCheck } from "../src/core/redoCheck.js";
import { comparisonHolds, type ComparisonOperator } from "../src/core/quantityIntervals.js";
import { valueWithUnit } from "../src/core/quantityText.js";
import type { Formalization, Literal, Quantity, Rule } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { lit } from "./helpers.js";

const ARTICLES: Article[] = [
  { label: "第1条", text: "交通費が3万円を超える出張は、事前に申請する。" },
  { label: "第2条", text: "日帰りの出張は、申請を要しない。" },
];

const FARE: Quantity = { id: "Fare", label: "交通費", unit: "円" };

type Compared = { id: string; operator: ComparisonOperator; value: number; quantity?: string };

const fareReading = (
  compared: Compared[],
  rules: Rule[],
  quantities: Quantity[] = [FARE],
): Formalization => ({
  entity: "出張",
  quantities,
  predicates: [
    { id: "Apply", label: "事前に申請する" },
    ...compared.map(({ id, operator, value, quantity = "Fare" }) => ({
      id,
      label: `${id} の比較`,
      comparison: { quantity, operator, value },
    })),
  ],
  rules,
  assumptions: [],
  limitations: [],
});

const first = (when: Literal[], then: Literal[] = [lit("Apply")]): Rule => ({
  id: "rule1",
  article: "第1条",
  source: "s",
  when,
  then: { kind: "all", literals: then },
});

const splitsOf = (readings: Formalization[]) => readingSplits(readings, ARTICLES);

describe("reading comparisons: the atom of a compared property", () => {
  it("does not split one comparison written two ways", () => {
    const over = fareReading([{ id: "Over", operator: ">", value: 30000 }], [first([lit("Over")])]);
    const atLeast = fareReading(
      [{ id: "AtLeast", operator: ">=", value: 30001 }],
      [first([lit("AtLeast")])],
    );
    assert.deepEqual(splitsOf([over, atLeast]), []);
  });

  it("does not split a comparison and the negation of its opposite", () => {
    const over = fareReading([{ id: "Over", operator: ">", value: 30000 }], [first([lit("Over")])]);
    const notAtMost = fareReading(
      [{ id: "AtMost", operator: "<=", value: 30000 }],
      [first([lit("AtMost", true)])],
    );
    assert.deepEqual(splitsOf([over, notAtMost]), []);
  });

  it("splits comparisons with different thresholds", () => {
    const at30000 = fareReading(
      [{ id: "Over", operator: ">", value: 30000 }],
      [first([lit("Over")])],
    );
    const at50000 = fareReading(
      [{ id: "Over", operator: ">", value: 50000 }],
      [first([lit("Over")])],
    );
    assert.deepEqual(
      splitsOf([at30000, at50000]).map((split) => split.article),
      ["第1条"],
    );
  });

  it("splits comparisons whose quantities differ only in their unit", () => {
    const yen = fareReading([{ id: "Over", operator: ">", value: 3 }], [first([lit("Over")])]);
    const manYen = fareReading(
      [{ id: "Over", operator: ">", value: 3 }],
      [first([lit("Over")])],
      [{ ...FARE, unit: "万円" }],
    );
    assert.deepEqual(
      splitsOf([yen, manYen]).map((split) => split.article),
      ["第1条"],
    );
  });
});

describe("reading comparisons: which quantity, and many properties", () => {
  it("tells a quantity by its name and unit, not by its id", () => {
    const fare = fareReading([{ id: "Over", operator: ">", value: 3 }], [first([lit("Over")])]);
    const cost = fareReading(
      [{ id: "Over", operator: ">", value: 3, quantity: "Cost" }],
      [first([lit("Over")])],
      [{ ...FARE, id: "Cost", label: " 交通費 " }],
    );
    assert.deepEqual(splitsOf([fare, cost]), []);
  });

  it("compares a property as written by the same atom when there are many", () => {
    const plain = Array.from({ length: MAX_TABLE_VARIABLES }, (__, index) => lit(`P${index}`));
    const many = (compared: Compared): Formalization => {
      const made = fareReading([compared], [first([...plain, lit(compared.id)])]);
      return {
        ...made,
        predicates: [
          ...made.predicates,
          ...plain.map((literal) => ({ id: literal.predicate, label: literal.predicate })),
        ],
      };
    };
    const over = many({ id: "Over", operator: ">", value: 30000 });
    const atLeast = many({ id: "AtLeast", operator: ">=", value: 30001 });
    const higher = many({ id: "Over", operator: ">", value: 50000 });
    assert.deepEqual(splitsOf([over, atLeast]), []);
    const [split] = splitsOf([over, higher]);
    assert.equal(split?.written, true);
  });
});

describe("reading comparisons: rows no integer can give", () => {
  it("does not split readings that mean the same once the interval rule is applied", () => {
    const compared: Compared[] = [
      { id: "Over10", operator: ">", value: 10 },
      { id: "Over5", operator: ">", value: 5 },
    ];
    const alone = fareReading(compared, [first([lit("Over10")])]);
    const both = fareReading(compared, [first([lit("Over10"), lit("Over5")])]);
    assert.deepEqual(splitsOf([alone, both]), []);
  });

  it("knows a value equal to a limit lies within it", () => {
    const compared: Compared[] = [
      { id: "Is5", operator: "=", value: 5 },
      { id: "Over5", operator: ">", value: 5 },
    ];
    const equal = fareReading(compared, [first([lit("Is5")])]);
    const equalWithin = fareReading(compared, [first([lit("Is5"), lit("Over5", true)])]);
    assert.deepEqual(splitsOf([equal, equalWithin]), []);
  });

  it("still splits readings that differ on a value some integer has", () => {
    const compared: Compared[] = [
      { id: "Over10", operator: ">", value: 10 },
      { id: "Over5", operator: ">", value: 5 },
    ];
    const ten = fareReading(compared, [first([lit("Over10")])]);
    const five = fareReading(compared, [first([lit("Over5")])]);
    assert.deepEqual(
      splitsOf([ten, five]).map((split) => split.article),
      ["第1条"],
    );
  });

  it("finds a redone formula the same when it says the chosen comparison another way", () => {
    const chosen = fareReading(
      [{ id: "Over", operator: ">", value: 30000 }],
      [first([lit("Over")])],
    );
    const other = fareReading(
      [{ id: "Over", operator: ">", value: 50000 }],
      [first([lit("Over")])],
    );
    const readings = [other, chosen];
    const [split] = splitsOf(readings);
    assert.ok(split !== undefined);
    const choices = [{ named: "第1条", split, members: split.groups[1]?.members ?? [] }];
    const redone = fareReading(
      [{ id: "AtLeast", operator: ">=", value: 30001 }],
      [first([lit("AtLeast")])],
    );
    assert.deepEqual(redoCheck(redone, choices, readings, ARTICLES).differs, []);
    assert.deepEqual(redoCheck(other, choices, readings, ARTICLES).differs, ["第1条"]);
  });
});

describe("reading back comparisons", () => {
  it("sends and shows each compared description with its formula", () => {
    const formalization = fareReading(
      [{ id: "Over", operator: ">", value: 30000 }],
      [{ ...first([lit("Over")]), source: ARTICLES[0]?.text ?? "" }],
    );
    const plan = readBackPlan(formalization, ARTICLES);
    const payload = readBackPayload(formalization, plan.items);
    assert.deepEqual(
      payload.predicates.map((predicate) => predicate.label),
      ["事前に申請する", "Over の比較（交通費 > 30000円）"],
    );
    assert.ok(readBackPreview(payload).includes("  述語 Over: Over の比較（交通費 > 30000円）"));
  });
});

const alwaysOver3 = (quantities: Quantity[]): Formalization =>
  fareReading([{ id: "Over", operator: ">", value: 3 }], [first([], [lit("Over")])], quantities);

describe("reading comparisons: equality, conclusions and quantity names", () => {
  it("splits an equality from the limit at the same value", () => {
    const equal = fareReading([{ id: "Is5", operator: "=", value: 5 }], [first([lit("Is5")])]);
    const atMost = fareReading(
      [{ id: "AtMost5", operator: "<=", value: 5 }],
      [first([lit("AtMost5")])],
    );
    const WITNESS = 4;
    const at = (operator: ComparisonOperator) =>
      comparisonHolds({ predicate: "x", quantity: "Fare", operator, value: 5 }, WITNESS);
    assert.notEqual(at("="), at("<="));
    assert.deepEqual(
      splitsOf([equal, atMost]).map((split) => split.article),
      ["第1条"],
    );
  });

  it("applies the interval rule to comparisons in conclusions", () => {
    const compared: Compared[] = [
      { id: "Over10", operator: ">", value: 10 },
      { id: "Over5", operator: ">", value: 5 },
    ];
    const alone = fareReading(compared, [first([], [lit("Over10")])]);
    const both = fareReading(compared, [first([], [lit("Over10"), lit("Over5")])]);
    assert.deepEqual(splitsOf([alone, both]), []);
  });

  it("splits quantities that share id, unit and threshold but not their name", () => {
    const fare = alwaysOver3([FARE]);
    const lodging = alwaysOver3([{ ...FARE, label: "宿泊費" }]);
    assert.deepEqual(
      splitsOf([fare, lodging]).map((split) => split.article),
      ["第1条"],
    );
  });

  it("keeps an undeclared quantity apart from any declared name and unit", () => {
    const undeclared = alwaysOver3([]);
    const lookalike = alwaysOver3([{ id: "Fare", label: "undeclared quantity", unit: "Fare" }]);
    assert.deepEqual(
      splitsOf([undeclared, lookalike]).map((split) => split.article),
      ["第1条"],
    );
  });

  it("reads a comparison outside the exact range as its description", () => {
    const outOfRange = fareReading(
      [{ id: "Over", operator: ">", value: Number.MAX_SAFE_INTEGER }],
      [first([lit("Over")])],
    );
    const described: Formalization = {
      ...outOfRange,
      predicates: outOfRange.predicates.map(({ id, label }) => ({ id, label })),
    };
    assert.deepEqual(splitsOf([outOfRange, described]), []);
  });
});

describe("reading comparisons: a unit that begins with a digit", () => {
  const hundredYen = fareReading(
    [{ id: "AtMost", operator: "<=", value: 3 }],
    [{ ...first([lit("AtMost")]), source: ARTICLES[0]?.text ?? "" }],
    [{ ...FARE, unit: "100円" }],
  );
  const yen = fareReading(
    [{ id: "AtMost", operator: "<=", value: 3100 }],
    [{ ...first([lit("AtMost")]), source: ARTICLES[0]?.text ?? "" }],
  );
  const APART = "（交通費 ≤ 3（単位「100円」））";
  const JOINED = "（交通費 ≤ 3100円）";

  it("keeps the number and the unit apart in what is sent and shown", () => {
    const labels = [hundredYen, yen].map((formalization) => {
      const plan = readBackPlan(formalization, ARTICLES);
      return readBackPayload(formalization, plan.items).predicates.at(-1)?.label;
    });
    assert.deepEqual(labels, [`AtMost の比較${APART}`, `AtMost の比較${JOINED}`]);
  });

  it("keeps them apart in the split's options and the saved choice", () => {
    const readings = [hundredYen, yen];
    const [split] = splitsOf(readings);
    assert.ok(split !== undefined);
    const question = splitQuestion(split, readings);
    assert.ok(question.options[0]?.includes(APART));
    assert.ok(question.options[1]?.includes(JOINED));
    assert.ok(chosenReading(question, question.options[0] ?? "").includes(APART));
  });

  it("keeps them apart in the values of a scene", () => {
    const shown = describeAnalysis(hundredYen, analyze(hundredYen)).join("\n");
    assert.match(shown, /交通費は -?\d+（単位「100円」）/);
  });
});

describe("a value written with its unit", () => {
  it("joins a unit that begins with anything but a digit, and sets one that does apart", () => {
    assert.deepEqual(
      ["円", "", "日", "万円", "100円", "１００円", " 100円"].map((unit) => valueWithUnit(3, unit)),
      [
        "3円",
        "3",
        "3日",
        "3万円",
        "3（単位「100円」）",
        "3（単位「１００円」）",
        "3（単位「 100円」）",
      ],
    );
  });
});
