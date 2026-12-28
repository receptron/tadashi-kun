import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergePermissionReplies } from "../src/core/permissionExtraction.js";
import type { ComparisonOperator } from "../src/core/quantityIntervals.js";
import type { Formalization, Quantity } from "../src/core/schema.js";
import { lit, rule } from "./helpers.js";
import { fullReply, type WrittenReply } from "./permissionReplies.js";
import { mayWorkRemotely } from "./permissionsStepFakes.js";
import { compared, comparedFormalization } from "./quantityHelpers.js";
import {
  ARTICLES,
  banned,
  clashed,
  DAYS,
  declaring,
  FARE,
  refusedAtMerge,
  refusedOnLoad,
  reportOf,
  SECTIONS,
} from "./declaredComparisons.js";

const comparing = (
  id: string,
  label: string,
  quantity: string,
  operator: ComparisonOperator,
  value: number,
) => ({ id, label, comparison: { quantity, operator, value } });

const acceptedBy = (formalization: Formalization, reply: WrittenReply) => {
  const merged = mergePermissionReplies(formalization, [ARTICLES], [fullReply(reply)]);
  assert.ok(merged.ok, JSON.stringify(merged));
};

const ROUND_FARE: Quantity = { id: "RoundFare", label: "往復交通費", unit: "円" };

describe("a new comparison whose description names a quantity", () => {
  it("is refused whole, saving nothing, when it names another quantity than the one compared", async () => {
    const reply = declaring(
      [comparing("Small", "交通費が1万円以下", "Days", "<=", 10000)],
      [lit("Small")],
      [DAYS],
    );
    const { saves, output } = await reportOf(banned, reply);
    assert.deepEqual(saves, []);
    const says =
      "述語 Small の説明「交通費が1万円以下」は量「交通費」に触れていますが、比べる量は Days です。比較の説明には、比べる量の名前を書いてください";
    assert.ok(output.includes(says), output);
    refusedOnLoad(reply, says);
  });

  it("is accepted, and searched, when it names the quantity compared", async () => {
    const reply = declaring(
      [comparing("Small", "交通費が1万円以下", "Fare", "<=", 10000)],
      [lit("Small")],
    );
    const { report, saves, output } = await reportOf(banned, reply);
    assert.equal(saves.length, 1, output);
    assert.ok(!clashed(report), output);
  });

  it("is accepted when it names no quantity, or its own beside another", () => {
    acceptedBy(
      banned,
      declaring([comparing("Small", "少額", "Days", "<=", 3)], [lit("Small")], [DAYS]),
    );
    const both = comparing(
      "Small",
      "交通費が1万円以下で、出発までの日数が3日以上",
      "Fare",
      "<=",
      10000,
    );
    acceptedBy(banned, declaring([both], [lit("Small")], [DAYS]));
  });

  it("names only the longer quantity when one name holds the other", () => {
    const longer = (quantity: string) =>
      declaring(
        [comparing("Small", "往復交通費が1万円以下", quantity, "<=", 10000)],
        [lit("Small")],
        [ROUND_FARE],
      );
    acceptedBy(banned, longer("RoundFare"));
    refusedAtMerge([longer("Fare")], "量「往復交通費」に触れていますが、比べる量は Fare です");
  });
});

// 点数 has no unit, so the sent formula 点数 ≥ 5 is a prefix of a new 点数 ≥ 50.
const scored: Formalization = {
  ...comparedFormalization(
    ["Remote"],
    [compared("Passed", ">=", 5, "Score")],
    [{ ...rule("rule1", [lit("Passed")], "all", [lit("Remote", true)]), article: "第1条" }],
  ),
  quantities: [{ id: "Score", label: "点数", unit: "" }],
};

describe("a new comparison's own formula holding a sent formula", () => {
  const high = (label: string) =>
    declaring([comparing("High", label, "Score", ">=", 50)], [lit("High")]);

  it("is accepted when the sent formula lies only inside its own", () => {
    acceptedBy(scored, high("点数 ≥ 50"));
  });

  it("is refused when the sent formula is also written apart from its own", () => {
    const merged = mergePermissionReplies(
      scored,
      [ARTICLES],
      [fullReply(high("点数 ≥ 50（点数 ≥ 5）"))],
    );
    assert.ok(
      !merged.ok &&
        merged.problems.some((problem) => problem.includes("述語 Passed の比較の式「点数 ≥ 5」")),
      JSON.stringify(merged),
    );
  });
});

describe("a quantity told differently", () => {
  it("is refused at merge and on load when the sent one comes back with another unit", () => {
    const reply = declaring(
      [comparing("Small", "交通費が少ない", "Fare", "<", 3)],
      [lit("Small")],
      [{ ...FARE, unit: "銭" }],
    );
    const says = "量 Fare は、送った量と同じ名前ですが、説明か単位が違います";
    refusedAtMerge([reply], says);
    refusedOnLoad(reply, says);
  });

  it("is refused when two sections give one id different names", () => {
    const inArticle = (label: string, article: string): WrittenReply => ({
      predicates: [comparing("Short", "出発まで3日以内", "Days", "<=", 3)],
      quantities: [{ ...DAYS, label }],
      permissions: [{ ...mayWorkRemotely, article, when: [lit("Short")] }],
    });
    const merged = mergePermissionReplies(
      banned,
      SECTIONS,
      [inArticle("出発までの日数", "第1条"), inArticle("出発までの日の数", "第2条")].map(fullReply),
    );
    assert.deepEqual(merged, {
      ok: false,
      problems: ["量 Days の名前か単位が区切りによって違います"],
    });
  });
});
