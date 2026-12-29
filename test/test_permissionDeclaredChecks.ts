import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergePermissionReplies } from "../src/core/permissionExtraction.js";
import type { ComparisonOperator } from "../src/core/quantityIntervals.js";
import { parseSavedJson } from "../src/core/savedJson.js";
import { stateSchema } from "../src/core/state.js";
import { lit } from "./helpers.js";
import { fullReply, type WrittenReply } from "./permissionReplies.js";
import { formalization as plainFormulas, mayWorkRemotely, textOf } from "./permissionsStepFakes.js";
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
} from "./declaredComparisons.js";

const onDays = (id: string, operator: ComparisonOperator, value: number, label = id) => ({
  id,
  label,
  comparison: { quantity: "Days", operator, value },
});
const BAN_FORMULA = `交通費 ≥ ${BAN_FROM_YEN}円`;

const mergedOnce = (reply: WrittenReply) =>
  mergePermissionReplies(banned, [ARTICLES], [fullReply(reply)]);

describe("a new comparison described with another comparison's formula", () => {
  it("is refused whole, saving nothing, when it copies the description sent for the ban", async () => {
    const copied = onDays("Small", "<=", 6, `Fare >= ${BAN_FROM_YEN}（${BAN_FORMULA}）`);
    const reply = declaring([copied], [lit("Small", true)], [DAYS]);
    const { saves, output } = await reportOf(banned, reply);
    assert.deepEqual(saves, []);
    const says = `述語 Small の説明「${copied.label}」に、述語 ${FROM} の比較の式「${BAN_FORMULA}」が入っています`;
    assert.ok(output.includes(says), output);
    refusedOnLoad(reply, says);
  });

  it("is refused when the formula is only part of it, spaced differently", () => {
    const part = onDays("Small", "<=", 6, `交通費≥${BAN_FROM_YEN}円の出張で、出発まで6日以内`);
    refusedAtMerge([declaring([part], [lit("Small")], [DAYS])], `述語 ${FROM} の比較の式`);
  });

  it("is refused when the formula is another comparison the reading made", () => {
    const short = onDays("Short", "<=", 3, "出発まで3日以内");
    const long = onDays("Long", ">=", 10, "出発までの日数 ≤ 3日ではない");
    const reply = declaring([short, long], [lit("Short"), lit("Long")], [DAYS]);
    refusedAtMerge([reply], "述語 Long の説明「出発までの日数 ≤ 3日ではない」に、述語 Short");
  });

  it("is accepted when the formula in it is its own", () => {
    const own = onDays("Small", "<=", 6, "出発まで6日以内（出発までの日数 ≤ 6日）");
    const merged = mergedOnce(declaring([own], [lit("Small")], [DAYS]));
    assert.ok(merged.ok, JSON.stringify(merged));
  });
});

describe("a quantity one section declared and another section only used", () => {
  const declaringDays = (article: string): WrittenReply => ({
    predicates: [onDays("Short", "<=", 3)],
    quantities: [DAYS],
    permissions: [{ ...mayWorkRemotely, article, when: [lit("Short")] }],
  });
  const usingDays = (article: string): WrittenReply => ({
    predicates: [onDays("Long", ">=", 10)],
    quantities: [],
    permissions: [{ ...mayWorkRemotely, article, when: [lit("Long")] }],
  });

  it("is refused when the declaring section comes first", () => {
    refusedAtMerge(
      [declaringDays("第1条"), usingDays("第2条")],
      "区切り 2 の述語 Long の比較は、その区切りで宣言していない量 Days を使っています",
      SECTIONS,
    );
  });

  it("is refused when the declaring section comes last", () => {
    refusedAtMerge(
      [usingDays("第1条"), declaringDays("第2条")],
      "区切り 1 の述語 Long の比較は、その区切りで宣言していない量 Days を使っています",
      SECTIONS,
    );
  });
});

describe("a saved comparison value written as a fraction", () => {
  const reply = declaring([onDays("Small", "<=", 6)], [lit("Small")], [DAYS]);
  const loadedText = (text: string) => {
    const state = stateSchema.parse(parseSavedJson(text));
    return { state, found: loadedFrom(state) };
  };

  it("sets aside the saved permissions and still reads the formulas", () => {
    const text = textOf(savedState(reply));
    assert.ok(text.includes('"value": 6\n'), text);
    const { state, found } = loadedText(
      text.replace('"value": 6\n', '"value": 5.9999999999999999\n'),
    );
    assert.equal(found.kind, "invalid", JSON.stringify(found));
    assert.deepEqual(state.formalization, savedState(reply).formalization);
    assert.equal(loadedText(text).found.kind, "usable");
  });
});

describe("a comparison named as a sent quantity", () => {
  const namedFare = {
    id: "Fare",
    label: "交通費が6円未満",
    comparison: { quantity: "Fare", operator: "<" as const, value: 6 },
  };
  const problemsOf = (quantities: (typeof FARE)[]) => {
    const merged = mergedOnce(declaring([namedFare], [lit("Fare")], quantities));
    return merged.ok ? [] : merged.problems;
  };

  it("is refused alike whether the sent quantity is repeated or not", () => {
    assert.deepEqual(problemsOf([]), ["量 Fare は、述語と同じ名前です"]);
    assert.deepEqual(problemsOf([FARE]), problemsOf([]));
  });

  it("leaves a plain property of that name accepted, repeated or not", () => {
    const plain = { id: "Fare", label: "運賃を払う" };
    [[], [FARE]].forEach((quantities) => {
      const merged = mergedOnce(declaring([plain], [], quantities));
      assert.ok(merged.ok, JSON.stringify(merged));
    });
  });
});

describe("comparisons the reading made on a quantity of its own", () => {
  it("are searched as intervals: bounds no number meets never clash, and are named as unsearched", async () => {
    const short = onDays("Short", "<=", 3, "出発まで3日以内");
    const long = onDays("Long", ">=", 10, "出発まで10日以上");
    const reply = declaring([short, long], [lit("Short"), lit("Long")], [DAYS]);
    const { report, saves, output } = await reportOf(banned, reply);
    assert.equal(saves.length, 1, output);
    assert.equal(searched(report), "unexamined", output);
    assert.ok(
      report.some((line) => line.includes("見つかりませんでした")),
      output,
    );
  });

  it("refuse two new names for one comparison", () => {
    const reply = declaring(
      [onDays("Short1", "<=", 3, "三日以内"), onDays("Short2", "<=", 3, "3日以内")],
      [lit("Short1"), lit("Short2")],
      [DAYS],
    );
    refusedAtMerge([reply], "述語 Short1 と Short2 は、同じ比較");
  });

  // The bounds shift a value by one, so the outermost safe integers are themselves refused.
  it("are accepted just inside the exact integers and refused at their ends, both ways", () => {
    const at = (value: number) => declaring([onDays("Edge", "<", value)], [lit("Edge")], [DAYS]);
    [Number.MAX_SAFE_INTEGER - 1, -Number.MAX_SAFE_INTEGER + 1].forEach((value) => {
      const merged = mergedOnce(at(value));
      assert.ok(merged.ok, `${value} ${JSON.stringify(merged)}`);
    });
    [Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER].forEach((value) =>
      refusedAtMerge([at(value)], "正確に扱える範囲の整数ではありません"),
    );
  });
});

describe("one property compared differently in two sections", () => {
  type Compared = { quantity: string; operator: ComparisonOperator; value: number } | null;
  const inArticle = (comparison: Compared, article: string): WrittenReply => ({
    predicates: [{ id: "Small", label: "少ない", comparison }],
    quantities: [DAYS],
    permissions: [{ ...mayWorkRemotely, article, when: [lit("Small")] }],
  });
  const days = { quantity: "Days", operator: "<" as const, value: 3 };
  const DIFFERENT: [string, Compared][] = [
    ["by operator", { ...days, operator: "<=" }],
    ["by quantity", { ...days, quantity: "Fare" }],
    ["by having none", null],
  ];

  DIFFERENT.forEach(([name, other]) => {
    it(`is refused when they differ ${name}`, () => {
      refusedAtMerge(
        [inArticle(days, "第1条"), inArticle(other, "第2条")],
        "述語 Small の比較が区切りによって違います",
        SECTIONS,
      );
    });
  });
});

describe("a condition by role when only the reading compares", () => {
  it("is told to use the comparisons the reading made too", () => {
    const named = { id: "Receipt", label: "出発までの日数を申告した" };
    const reply = declaring(
      [onDays("Short", "<=", 3, "出発まで3日以内"), named],
      [lit("Receipt")],
      [DAYS],
    );
    const merged = mergePermissionReplies(plainFormulas, [ARTICLES], [fullReply(reply)]);
    assert.ok(merged.ok, JSON.stringify(merged));
    assert.ok(
      merged.block.unrepresented?.[0]?.reason.endsWith(
        "量の比較は、送った比較の述語かその否定か、読み取りで作った比較の述語かその否定で書いてください",
      ),
      JSON.stringify(merged.block),
    );
  });
});
