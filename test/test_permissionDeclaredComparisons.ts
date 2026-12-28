import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergePermissionReplies } from "../src/core/permissionExtraction.js";
import type { ComparisonOperator } from "../src/core/quantityIntervals.js";
import type { Quantity } from "../src/core/schema.js";
import { lit } from "./helpers.js";
import { fullReply, type WrittenReply } from "./permissionReplies.js";
import { formalization as plainFormulas, mayWorkRemotely } from "./permissionsStepFakes.js";
import { compared, ORACLE_OPERATORS, oracleHolds } from "./quantityHelpers.js";
import {
  ARTICLES,
  BAN_FROM_YEN,
  banned,
  DAYS,
  declaring,
  FARE,
  FROM,
  loadedFrom,
  refusedAtMerge,
  refusedOnLoad,
  reportOf,
  savedState,
  searched,
  SECTIONS,
  smallFare,
} from "./declaredComparisons.js";

// The permission meets the ban when some whole amount of yen satisfies both.
const meetsBan = (operator: ComparisonOperator, value: number, negated: boolean): boolean => {
  const low = Math.min(value, BAN_FROM_YEN) - 2;
  const high = Math.max(value, BAN_FROM_YEN) + 2;
  return Array.from({ length: high - low + 1 }, (_unused, index) => low + index).some(
    (yen) =>
      oracleHolds(compared("Small", operator, value), yen) !== negated && yen >= BAN_FROM_YEN,
  );
};

describe("a comparison the permission reading declares is searched as a comparison", () => {
  it("clashes exactly when some whole amount meets both, for every operator and polarity", async () => {
    // The ban's own comparison under a new name is refused, not searched.
    const cases = ORACLE_OPERATORS.flatMap((operator) =>
      [BAN_FROM_YEN - 1, BAN_FROM_YEN, BAN_FROM_YEN + 1].flatMap((value) =>
        [false, true].map((negated) => ({ operator, value, negated })),
      ),
    ).filter(({ operator, value }) => !(operator === ">=" && value === BAN_FROM_YEN));
    const found = await Promise.all(
      cases.map(async ({ operator, value, negated }) => {
        const reply = declaring([smallFare(operator, value)], [lit("Small", negated)]);
        const { report, output, saves } = await reportOf(banned, reply);
        assert.ok(!output.includes("式に表せなかった"), output);
        assert.equal(saves.length, 1, output);
        return searched(report);
      }),
    );
    assert.deepEqual(
      found,
      cases.map(({ operator, value, negated }) =>
        meetsBan(operator, value, negated) ? "clash" : "none",
      ),
    );
    assert.ok(found.includes("clash") && found.includes("none"));
  });

  it("finds the clash for a quantity the reading added, which the ban does not limit", async () => {
    const reply = declaring([smallFare("<=", 7, "Days")], [lit("Small")], [DAYS]);
    const { report, saves, output } = await reportOf(banned, reply);
    assert.equal(searched(report), "clash", output);
    assert.ok(
      report.some((line) => line.includes("出発までの日数 ≤ 7日")),
      output,
    );
    assert.deepEqual(saves[0]?.block.quantities, [DAYS]);
  });

  it("does not save a sent quantity the reading repeats as it was sent", async () => {
    const reply = declaring([smallFare("<", BAN_FROM_YEN)], [lit("Small")], [FARE]);
    const { report, saves, output } = await reportOf(banned, reply);
    assert.equal(searched(report), "none", output);
    assert.equal(saves[0]?.block.quantities, undefined);
    assert.deepEqual(saves[0]?.block.predicates, [
      {
        id: "Small",
        label: `Fare < ${BAN_FROM_YEN}`,
        comparison: smallFare("<", BAN_FROM_YEN).comparison,
      },
    ]);
  });
});

const REFUSED: { name: string; reply: WrittenReply; says: string; loadSays?: string }[] = [
  {
    name: "a sent quantity's id with another label",
    reply: declaring([smallFare("<", 1)], [lit("Small")], [{ ...FARE, label: "運賃" }]),
    says: "量 Fare は、送った量と同じ名前ですが",
  },
  {
    name: "a sent quantity under a second id",
    reply: declaring([smallFare("<", 1, "Cost")], [lit("Small")], [{ ...FARE, id: "Cost" }]),
    says: "二つの名前に付いています",
  },
  {
    name: "a quantity named as a property",
    reply: declaring([smallFare("<", 1, "Remote")], [lit("Small")], [{ ...DAYS, id: "Remote" }]),
    says: "量 Remote は、述語と同じ名前です",
  },
  {
    name: "a quantity declared twice in one reply with different units",
    reply: declaring(
      [smallFare("<", 1, "Days")],
      [lit("Small")],
      [DAYS, { ...DAYS, unit: "時間" }],
    ),
    says: "量 Days に、違う名前か単位が二つあります",
    loadSays: "量 Days が二つあります",
  },
  {
    name: "a comparison on a quantity nobody declared",
    reply: declaring([smallFare("<", 1, "Weight")], [lit("Small")]),
    says: "区切り 1 の述語 Small の比較は、その区切りで宣言していない量 Weight を使っています",
    loadSays: "述語 Small の比較が、どこにもない量 Weight を使っています",
  },
  {
    name: "a value past the exact integers",
    reply: declaring([smallFare("<", Number.MAX_SAFE_INTEGER + 1)], [lit("Small")]),
    says: "正確に扱える範囲の整数ではありません",
    loadSays: "保存した許可の形が読めません",
  },
  {
    name: "a new name for the comparison the formulas already have",
    reply: declaring([smallFare(">=", BAN_FROM_YEN)], [lit("Small")]),
    says: `述語 ${FROM} と Small は、同じ比較`,
  },
];

describe("a reading's comparisons and quantities are refused whole when they are wrong", () => {
  REFUSED.forEach(({ name, reply, says, loadSays }) => {
    it(`refuses ${name} at merge and on load`, () => {
      refusedAtMerge([reply], says);
      refusedOnLoad(reply, loadSays ?? says);
    });
  });

  it("refuses one property compared differently in two sections", () => {
    const inArticle = (value: number, article: string): WrittenReply => ({
      predicates: [{ ...smallFare("<", value), label: "交通費が少ない" }],
      quantities: [],
      permissions: [{ ...mayWorkRemotely, article, when: [lit("Small")] }],
    });
    refusedAtMerge(
      [inArticle(1, "第1条"), inArticle(2, "第2条")],
      "述語 Small の比較が区切りによって違います",
      SECTIONS,
    );
  });

  it("refuses one quantity described differently in two sections, and merges it when equal", () => {
    const using = (quantity: Quantity, article: string): WrittenReply => ({
      ...declaring([smallFare("<", 1, "Days")], [lit("Small")], [quantity]),
      permissions: [{ ...mayWorkRemotely, article, when: [lit("Small")] }],
    });
    refusedAtMerge(
      [using(DAYS, "第1条"), using({ ...DAYS, unit: "時間" }, "第2条")],
      "量 Days の名前か単位が区切りによって違います",
      SECTIONS,
    );
    const merged = mergePermissionReplies(
      banned,
      SECTIONS,
      [using(DAYS, "第1条"), using(DAYS, "第2条")].map(fullReply),
    );
    assert.ok(merged.ok, JSON.stringify(merged));
    assert.deepEqual(merged.block.quantities, [DAYS]);
  });
});

describe("the role rules count what the reading declared", () => {
  it("sets aside a plain property naming a quantity only the reading added", () => {
    const named = { id: "LongLead", label: "出発までの日数が長い" };
    const reply = declaring([smallFare("<=", 7, "Days"), named], [lit("LongLead")], [DAYS]);
    const merged = mergePermissionReplies(banned, [ARTICLES], [fullReply(reply)]);
    assert.ok(merged.ok, JSON.stringify(merged));
    assert.deepEqual(merged.block.permissions, []);
    assert.equal(merged.block.unrepresented?.length, 1);
  });

  it("checks conditions by role when the only comparison is one the reading declared", () => {
    const receipt = { id: "Receipt", label: "出発までの日数を申告した" };
    const reply = declaring([smallFare("<=", 7, "Days"), receipt], [lit("Receipt")], [DAYS]);
    const merged = mergePermissionReplies(plainFormulas, [ARTICLES], [fullReply(reply)]);
    assert.ok(merged.ok, JSON.stringify(merged));
    assert.deepEqual(merged.block.permissions, []);
    assert.equal(merged.block.unrepresented?.length, 1);
  });

  it("refuses to load a saved condition naming a quantity only the reading added", () => {
    const named = { id: "LongLead", label: "出発までの日数が長い" };
    const reply = declaring([smallFare("<=", 7, "Days"), named], [lit("LongLead")], [DAYS]);
    refusedOnLoad(reply, "LongLead");
  });

  it("refuses a permission whose permitted act is a comparison it declared", () => {
    const reply: WrittenReply = {
      predicates: [smallFare("<", 1)],
      quantities: [],
      permissions: [{ ...mayWorkRemotely, permits: lit("Small") }],
    };
    refusedAtMerge([reply], "許可 permission1 の行いが量の比較になっています");
  });
});

describe("a block with declared quantities", () => {
  it("is loaded back with the same quantities and comparisons it was saved with", () => {
    const reply = declaring([smallFare("<=", 7, "Days")], [lit("Small")], [DAYS]);
    const found = loadedFrom(savedState(reply));
    assert.ok(found.kind === "usable", JSON.stringify(found));
    assert.deepEqual(found.quantities, [...(banned.quantities ?? []), DAYS]);
    assert.deepEqual(found.predicates, [...banned.predicates, smallFare("<=", 7, "Days")]);
  });
});
