import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { foldedActPairs } from "../src/core/foldedActs.js";
import type { Formalization, Predicate } from "../src/core/schema.js";

const REMOTE = "在宅勤務する";
const OVER: Predicate = {
  id: "Over",
  label: "交通費が3万円を超える",
  comparison: { quantity: "Fare", operator: ">", value: 30000 },
};

const vocabulary = (predicates: Predicate[]): Formalization => ({
  entity: "社員",
  predicates,
  quantities: [{ id: "Fare", label: "交通費", unit: "円" }],
  rules: [],
  assumptions: [],
  limitations: [],
});

const pairsFor = (base: string, folded: string, withComparison = true) =>
  foldedActPairs(
    vocabulary([
      { id: "Base", label: base },
      { id: "Folded", label: folded },
      ...(withComparison ? [OVER] : []),
    ]),
  );

const FOLDED: { name: string; folded: string; withComparison?: boolean }[] = [
  { name: "a condition after it, in brackets", folded: `${REMOTE}（交通費が3万円を超える場合）` },
  { name: "half-width brackets", folded: `${REMOTE}(日帰りのとき)`, withComparison: false },
  { name: "a bracketed 場合のみ", folded: `${REMOTE}（日帰りの場合のみ）`, withComparison: false },
  { name: "a bracketed ときだけ", folded: `${REMOTE}（日帰りのときだけ）`, withComparison: false },
  { name: "a comparison after an ASCII comma", folded: `${REMOTE},交通費が3万円を超える` },
  { name: "a condition across a line break", folded: `${REMOTE}（日帰りの\n場合）` },
  { name: "a leading clause across a line break", folded: `日帰りの\nとき${REMOTE}` },
  {
    name: "a comparison inside longer bracket text",
    folded: `${REMOTE}（交通費が3万円を超える出張）`,
  },
  { name: "nested brackets", folded: `${REMOTE}（交通費（往復）が3万円を超える場合）` },
  { name: "a leading とき clause", folded: `交通費が3万円を超えるとき${REMOTE}` },
  {
    name: "a leading 場合には clause and comma",
    folded: `交通費が3万円を超える場合には、${REMOTE}`,
  },
  { name: "a comparison's whole label in brackets", folded: `${REMOTE}（交通費が3万円を超える）` },
  { name: "a comparison's whole label after a comma", folded: `${REMOTE}、交通費が3万円を超える` },
  { name: "a bracketed condition in front", folded: `（日帰りの場合）${REMOTE}` },
  { name: "a bracketed 場合は", folded: `${REMOTE}（日帰りの場合は）`, withComparison: false },
  { name: "a bracketed ときに", folded: `${REMOTE}（日帰りのときに）`, withComparison: false },
  { name: "a bracketed 場合には", folded: `${REMOTE}（日帰りの場合には）`, withComparison: false },
  { name: "a leading ときに clause", folded: `日帰りのときに${REMOTE}`, withComparison: false },
  {
    name: "a leading clause and an ASCII comma",
    folded: `日帰りの場合,${REMOTE}`,
    withComparison: false,
  },
  {
    name: "a condition without any comparison",
    folded: `${REMOTE}（日帰りの場合）`,
    withComparison: false,
  },
];

const KEPT: { name: string; base: string; folded: string }[] = [
  { name: "a comparison after a colon", base: REMOTE, folded: `${REMOTE}：交通費が3万円を超える` },
  {
    name: "a comparison after an ASCII colon",
    base: REMOTE,
    folded: `${REMOTE}:交通費が3万円を超える`,
  },
  { name: "a quantity as the object", base: "支給する", folded: "交通費を支給する" },
  {
    name: "a quantity naming what is approved",
    base: "承認を受ける",
    folded: "交通費の承認を受ける",
  },
  {
    name: "a quantity naming what was applied for",
    base: "申請されている",
    folded: "交通費が事前に申請されている",
  },
  { name: "an embedded verb of another act", base: "支給する", folded: "支給する交通費を承認する" },
  { name: "a bare quantity in brackets", base: "支給する", folded: "支給する（交通費）" },
  { name: "a following act", base: REMOTE, folded: `${REMOTE}社員に交通費を支給する` },
  { name: "a leading act", base: REMOTE, folded: `交通費を受け取って${REMOTE}` },
  { name: "a condition said in other words", base: REMOTE, folded: `交通費が高ければ${REMOTE}` },
  { name: "とき that is not a condition", base: REMOTE, folded: `${REMOTE}（ときどき）` },
  { name: "a condition in the middle", base: REMOTE, folded: "在宅（日帰りの場合）勤務する" },
  { name: "場合 as a word in brackets", base: REMOTE, folded: `${REMOTE}（仕事の場合分けによる）` },
  { name: "場合 inside a word", base: REMOTE, folded: `仕事を場合分けして${REMOTE}` },
  { name: "brackets after other words", base: REMOTE, folded: `${REMOTE}社員（日帰りの場合）` },
  { name: "words on both sides", base: REMOTE, folded: `研修中に${REMOTE}（日帰りの場合）` },
  { name: "an unrelated act", base: REMOTE, folded: "出張する（日帰りの場合）" },
  {
    name: "two remarks around another act",
    base: "支給する",
    folded: "支給する（交通費）か否かを通知する（日帰りの場合）",
  },
  { name: "a trailing 場合 without brackets", base: REMOTE, folded: `${REMOTE}日帰りの場合` },
  { name: "a bracket holding only 場合", base: REMOTE, folded: `${REMOTE}（場合）` },
  {
    name: "a bracket holding only とき and a particle",
    base: REMOTE,
    folded: `${REMOTE}（ときには）`,
  },
  { name: "a leading 場合のみ", base: REMOTE, folded: `日帰りの場合のみ${REMOTE}` },
  { name: "a leading ときだけ", base: REMOTE, folded: `日帰りのときだけ${REMOTE}` },
  { name: "a bare leading 場合", base: REMOTE, folded: `場合${REMOTE}` },
  { name: "a bare leading とき", base: REMOTE, folded: `とき${REMOTE}` },
  {
    name: "a comparison after a sentence ends",
    base: "支給する",
    folded: "支給する。交通費が3万円を超える",
  },
];

describe("foldedActPairs", () => {
  FOLDED.forEach(({ name, folded, withComparison }) => {
    it(`finds an act with ${name}`, () => {
      assert.deepEqual(pairsFor(REMOTE, folded, withComparison), [
        { folded: "Folded", base: "Base" },
      ]);
    });
  });

  KEPT.forEach(({ name, base, folded }) => {
    it(`leaves ${name} alone`, () => {
      assert.deepEqual(pairsFor(base, folded), []);
    });
  });
});

describe("foldedActPairs, at the edges and with comparisons", () => {
  it("tries the other edge when the first does not hold, and gives the pair once", () => {
    const attend = { id: "Attend", label: "出勤する" };
    const folded = { id: "Folded", label: "出勤する社員がいる場合は出勤する" };
    assert.deepEqual(foldedActPairs(vocabulary([attend, folded])), [
      { folded: "Folded", base: "Attend" },
    ]);
  });

  it("matches a comparison whose own description has brackets or a trailing comma", () => {
    const high = (label: string): Predicate => ({ ...OVER, label });
    const pay = { id: "Pay", label: "支給する" };
    const withLabel = (label: string, folded: string) =>
      foldedActPairs(vocabulary([pay, { id: "Folded", label: folded }, high(label)]));
    assert.deepEqual(withLabel("（交通費が高い）", "支給する（交通費が高い）"), [
      { folded: "Folded", base: "Pay" },
    ]);
    assert.deepEqual(withLabel("交通費が高い、", "支給する交通費が高い、"), [
      { folded: "Folded", base: "Pay" },
    ]);
  });
});

describe("foldedActPairs and quantity names", () => {
  it("never counts a quantity's name in brackets, even when a comparison carries the brackets", () => {
    const pairs = foldedActPairs(
      vocabulary([
        { id: "Pay", label: "支給する" },
        { id: "PayFare", label: "支給する（交通費）" },
        { ...OVER, label: "（交通費）" },
      ]),
    );
    assert.deepEqual(pairs, []);
  });

  it("never counts a comparison found only inside a longer quantity name", () => {
    const abroad: Formalization = {
      ...vocabulary([
        { id: "Pay", label: "支給する" },
        { id: "PayAbroad", label: "支給する（海外交通費）" },
        { id: "PayNote", label: "支給する（海外交通費の精算）" },
        { ...OVER, label: "交通費" },
      ]),
      quantities: [{ id: "Fare", label: "海外交通費", unit: "円" }],
    };
    assert.deepEqual(foldedActPairs(abroad), []);
  });

  it("never counts a quantity's name with only commas around it", () => {
    const pairs = foldedActPairs(
      vocabulary([
        { id: "Pay", label: "支給する" },
        { id: "PayFare", label: "支給する交通費、" },
        { ...OVER, label: "交通費、" },
      ]),
    );
    assert.deepEqual(pairs, []);
  });

  it("still counts a bracketed comparison beside a quantity's name", () => {
    const pairs = foldedActPairs(
      vocabulary([
        { id: "Pay", label: "支給する" },
        { id: "Folded", label: "支給する（交通費（往復）が高い）" },
        { ...OVER, label: "（往復）が高い" },
      ]),
    );
    assert.deepEqual(pairs, [{ folded: "Folded", base: "Pay" }]);
  });

  it("never counts a quantity's bare name, even when a comparison is described by it", () => {
    const named = (folded: string) =>
      foldedActPairs(
        vocabulary([
          { id: "Pay", label: "支給する" },
          { id: "Folded", label: folded },
          { ...OVER, label: "交通費" },
        ]),
      );
    assert.deepEqual(named("支給する（交通費）"), []);
    assert.deepEqual(named("支給する、交通費"), []);
  });
});

describe("foldedActPairs, trimming", () => {
  it("trims the descriptions on both sides and the comparison's", () => {
    const padded = vocabulary([
      { id: "Base", label: ` ${REMOTE} ` },
      { id: "Folded", label: ` ${REMOTE}（交通費が3万円を超える） ` },
      { ...OVER, label: ` ${OVER.label} ` },
    ]);
    assert.deepEqual(foldedActPairs(padded), [{ folded: "Folded", base: "Base" }]);
  });
});

describe("foldedActPairs, whatever the order and the other predicates", () => {
  it("gives the same pair whichever is declared first", () => {
    const folded = { id: "Folded", label: `${REMOTE}（交通費が3万円を超える場合）` };
    const base = { id: "Remote", label: REMOTE };
    const pair = [{ folded: "Folded", base: "Remote" }];
    assert.deepEqual(foldedActPairs(vocabulary([folded, base, OVER])), pair);
    assert.deepEqual(foldedActPairs(vocabulary([OVER, base, folded])), pair);
  });

  it("does not take a comparison as the longer act beside a plain one", () => {
    const remote = { id: "Remote", label: REMOTE };
    const longer: Predicate = { ...OVER, id: "Longer", label: `${REMOTE}（日帰りの場合）` };
    assert.deepEqual(foldedActPairs(vocabulary([remote, longer, OVER])), []);
  });

  it("gives one pair when both edges hold the shorter description", () => {
    const alone = "（日帰りの場合）";
    const pairs = foldedActPairs(
      vocabulary([
        { id: "Alone", label: alone },
        { id: "Twice", label: `${alone}${alone}` },
      ]),
    );
    assert.deepEqual(pairs, [{ folded: "Twice", base: "Alone" }]);
  });

  it("does not take a blank description as the shorter act", () => {
    const pairs = foldedActPairs(
      vocabulary([
        { id: "Blank", label: "  " },
        { id: "Alone", label: "（日帰りの場合）" },
      ]),
    );
    assert.deepEqual(pairs, []);
  });

  it("does not take a comparison as either act", () => {
    const longer: Predicate = { ...OVER, id: "Longer", label: `${OVER.label}（日帰りの場合）` };
    assert.deepEqual(foldedActPairs(vocabulary([OVER, longer])), []);
    const plainLonger = { id: "Plain", label: `${OVER.label}（日帰りの場合）` };
    assert.deepEqual(foldedActPairs(vocabulary([OVER, plainLonger])), []);
  });

  it("does not count a comparison label the shorter act already holds", () => {
    const base = { id: "Base", label: `${OVER.label}ので${REMOTE}` };
    const folded = { id: "Folded", label: `${OVER.label}ので${REMOTE}（研修中）` };
    assert.deepEqual(foldedActPairs(vocabulary([base, folded, OVER])), []);
  });

  it("ignores blank labels and labels equal after trimming", () => {
    const blank = { id: "Blank", label: "  " };
    const spaced = { id: "Spaced", label: ` ${REMOTE} ` };
    assert.deepEqual(
      foldedActPairs(vocabulary([blank, spaced, { id: "Remote", label: REMOTE }])),
      [],
    );
  });
});

describe("foldedActPairs, the price of the quantity rule", () => {
  // A remark made only of quantity names, brackets, commas and white space is never a condition,
  // even where a comparison is described in exactly those words: such remarks may just name what
  // the act is about, and the clash search must not lose them.
  const QUANTITY_ONLY = [
    "支給する、（交通費）",
    "支給する（（交通費））",
    "支給する（交通費、交通費）",
    "支給する（ 交通費 ）",
    "支給する（交通費）（海外交通費）",
    "支給する【交通費】",
    "支給する「交通費」",
    "支給する［交通費］",
    "支給する〔交通費〕",
    "支給する（交通費・交通費）",
    "支給する（交通費。）",
    "支給する＜交通費＞",
    "支給する（交通費💰）",
  ];
  const DESCRIBED_AS = [
    "交通費",
    "（交通費）",
    "（（交通費））",
    "交通費、交通費",
    "（交通費）（海外交通費）",
    "【交通費】",
    "「交通費」",
    "［交通費］",
    "〔交通費〕",
    "交通費・交通費",
    "交通費。",
    "（交通費・交通費）",
    "（交通費。）",
    "＜交通費＞",
    "交通費💰",
    "（交通費💰）",
  ];

  QUANTITY_ONLY.forEach((folded) => {
    it(`deliberately never counts the quantity-only annotation in ${folded}`, () => {
      DESCRIBED_AS.forEach((label) => {
        const formalization: Formalization = {
          ...vocabulary([
            { id: "Pay", label: "支給する" },
            { id: "Folded", label: folded },
            { ...OVER, label },
          ]),
          quantities: [
            { id: "Fare", label: "交通費", unit: "円" },
            { id: "Abroad", label: "海外交通費", unit: "円" },
          ],
        };
        assert.deepEqual(foldedActPairs(formalization), [], label);
      });
    });
  });
});

describe("foldedActPairs, characters outside the basic plane", () => {
  it("still counts a letter that is not a symbol beside a quantity name", () => {
    const formalization: Formalization = {
      ...vocabulary([
        { id: "Pay", label: "支給する" },
        { id: "Folded", label: "支給する（交通費𠮷）" },
        { ...OVER, label: "交通費𠮷" },
      ]),
      quantities: [{ id: "Fare", label: "交通費", unit: "円" }],
    };
    assert.deepEqual(foldedActPairs(formalization), [{ folded: "Folded", base: "Pay" }]);
  });
});

const withQuantity = (
  quantity: string,
  predicates: Formalization["predicates"],
): Formalization => ({
  ...vocabulary(predicates),
  quantities: [{ id: "Fare", label: quantity, unit: "円" }],
});

describe("foldedActPairs, where the comparison and the condition stand", () => {
  it("leaves a comparison inside a quantity name that opens with a bracket", () => {
    const formalization = withQuantity("（交通費", [
      { id: "Pay", label: "支給する" },
      { id: "Folded", label: "支給する（交通費の精算）" },
      { ...OVER, label: "交通費" },
    ]);
    assert.deepEqual(foldedActPairs(formalization), []);
  });

  it("finds a leading comparison with the comma outside its description", () => {
    assert.deepEqual(pairsFor(REMOTE, `交通費が3万円を超える、${REMOTE}`), [
      { folded: "Folded", base: "Base" },
    ]);
  });

  it("leaves a leading comparison that ends a sentence", () => {
    assert.deepEqual(pairsFor(REMOTE, `交通費が3万円を超える。${REMOTE}`), []);
  });

  it("takes a bracketed condition only when it is not a quantity's name", () => {
    const predicates = [
      { id: "Pay", label: "支給する" },
      { id: "Folded", label: "支給する（特別な場合）" },
    ];
    assert.deepEqual(foldedActPairs(withQuantity("特別な場合", predicates)), []);
    assert.deepEqual(foldedActPairs(withQuantity("交通費", predicates)), [
      { folded: "Folded", base: "Pay" },
    ]);
  });
});

describe("foldedActPairs, the bounds of a bracketed comparison", () => {
  const pay = { id: "Pay", label: "支給する" };
  const pairsWith = (comparisonLabel: string, folded: string, quantity = "交通費") =>
    foldedActPairs(
      withQuantity(quantity, [
        pay,
        { id: "Folded", label: folded },
        { ...OVER, label: comparisonLabel },
      ]),
    );

  it("takes a comparison only when it lies wholly inside the brackets", () => {
    const folded = "支給する（交通費が高い）";
    assert.deepEqual(pairsWith("（交通費が高い", folded), []);
    assert.deepEqual(pairsWith("交通費が高い）", folded), []);
    assert.deepEqual(pairsWith("交通費が高い", folded), [{ folded: "Folded", base: "Pay" }]);
    assert.deepEqual(pairsWith("（交通費が高い）", folded), [{ folded: "Folded", base: "Pay" }]);
  });

  it("takes a comparison after a comma and a space", () => {
    assert.deepEqual(pairsWith("交通費が高い", "支給する、 交通費が高い"), [
      { folded: "Folded", base: "Pay" },
    ]);
  });

  it("does not read なら or 際 in brackets as a condition", () => {
    assert.deepEqual(pairsFor(REMOTE, `${REMOTE}（日帰りなら）`, false), []);
    assert.deepEqual(pairsFor(REMOTE, `${REMOTE}（日帰りの際）`, false), []);
  });

  it("trims a quantity's name before setting it aside", () => {
    assert.deepEqual(pairsWith("（交通費）", "支給する（交通費）", " 交通費 "), []);
  });
});
