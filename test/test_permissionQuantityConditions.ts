import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { mergePermissionReplies, type PermissionReply } from "../src/core/permissionExtraction.js";
import { savedPermissions } from "../src/core/savedPermissions.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { lit, rule } from "./helpers.js";
import { mayWorkRemotely, run, stateOf, withBlock } from "./permissionsStepFakes.js";
import { comparedFormalization, compared } from "./quantityHelpers.js";

const OVER = "FareOver30000";
const TOUCHES = "に触れています。量の比較は、送った比較の述語かその否定で書いてください";

// 第1条 forbids working remotely on a trip costing 50000 yen or more.
const withRule: Formalization = comparedFormalization(
  ["Remote"],
  [compared(OVER, ">", 30000), compared("FareFrom", ">=", 50000)],
  [{ ...rule("rule1", [lit("FareFrom")], "all", [lit("Remote", true)]), article: "第1条" }],
);

const declaring = (label: string, when: Literal[] = [lit("New", true)]): PermissionReply => ({
  predicates: [{ id: "New", label }],
  permissions: [{ ...mayWorkRemotely, when }],
});

const checkWith = (reply: PermissionReply) =>
  run(
    "check",
    stateOf({ formalization: withRule }),
    { analysis: analyze(withRule) },
    {
      replies: [reply],
    },
  );

const refused = async (reply: PermissionReply): Promise<void> => {
  const result = await checkWith(reply);
  assert.deepEqual(result.saves, []);
  assert.ok(result.output.includes(TOUCHES), result.output);
};

const accepted = async (reply: PermissionReply): Promise<void> => {
  const result = await checkWith(reply);
  assert.equal(result.saves.length, 1, result.output);
  assert.ok(!result.output.includes(TOUCHES), result.output);
};

describe("a new condition that names a compared quantity is refused", () => {
  ["交通費 > 30000円", "（交通費 > 30000円）", "高額 （交通費 > 30000円）"].forEach((label) => {
    it(`refuses a copy of the formula: ${label}`, () => refused(declaring(label)));
  });

  it("refuses a paraphrase that names the quantity", () =>
    refused(declaring("交通費が3万円を超える")));

  it("refuses, on purpose, a condition that only mentions the quantity", () =>
    // Safe here, but whether a new property restates a comparison cannot be told from its words.
    refused(declaring("交通費の領収書がある")));

  it("refuses one whose formula names a quantity that has no declared name", () => {
    const unnamed = { ...withRule, quantities: [] };
    const merged = mergePermissionReplies(
      unnamed,
      [splitArticles("第2条 乙。")],
      [declaring("Fare > 30000 の出張")],
    );
    assert.ok(
      !merged.ok && merged.problems.some((line) => line.includes("量「Fare > 30000」")),
      JSON.stringify(merged),
    );
  });
});

describe("conditions and acts that a new property may still be", () => {
  it("accepts a new condition that names no quantity", () =>
    accepted(declaring("部長の承認がある")));

  it("accepts a new act that names a quantity", () =>
    accepted({
      predicates: [{ id: "Claim", label: "交通費を精算する" }],
      permissions: [{ ...mayWorkRemotely, when: [], permits: lit("Claim") }],
    }));

  it("accepts the sent comparison and its negation", async () => {
    await accepted({ predicates: [], permissions: [{ ...mayWorkRemotely, when: [lit(OVER)] }] });
    await accepted({
      predicates: [],
      permissions: [{ ...mayWorkRemotely, when: [lit(OVER, true)] }],
    });
  });
});

describe("saved permissions with such a condition are not reused", () => {
  it("loads them as invalid even with a matching fingerprint", () => {
    const state = withBlock(
      stateOf({ formalization: withRule }),
      declaring("交通費が3万円を超える"),
    );
    const found = savedPermissions(state.permissions, {
      sourceDigest: state.sourceDigest,
      answers: state.answers,
      formalization: state.formalization ?? withRule,
    });
    assert.ok(
      found.kind === "invalid" && found.problems.some((line) => line.includes(TOUCHES)),
      JSON.stringify(found),
    );
  });
});
