import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { buildPermissionPrompt, permissionPayload } from "../src/core/permissionExtraction.js";
import { permissionConsentLines } from "../src/core/permissionPreview.js";
import { PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { createRandom, lit, randomFormalization, rule, seedFromEnv } from "./helpers.js";
import { mayWorkRemotely, run, stateOf } from "./permissionsStepFakes.js";
import { comparedFormalization, compared } from "./quantityHelpers.js";

const THRESHOLD_YEN = 30000;
const PROHIBITED_FROM_YEN = 50000;
const OVER = "FareOver30000";
const FROM = "FareFrom50000";
const OVER_FORMULA = `（交通費 > ${THRESHOLD_YEN}円）`;

// 第1条 forbids working remotely on a trip costing 50000 or more.
const withRule: Formalization = comparedFormalization(
  ["Remote"],
  [compared(OVER, ">", THRESHOLD_YEN), compared(FROM, ">=", PROHIBITED_FROM_YEN)],
  [{ ...rule("rule1", [lit(FROM)], "all", [lit("Remote", true)]), article: "第1条" }],
);

const ARTICLES = splitArticles("第1条 甲。\n第2条 乙。");
const ONE = { index: 0, total: 1 };

describe("permissionPayload sends a compared property with its formula", () => {
  it("adds the formula to the compared labels only, with no other field", () => {
    const payload = permissionPayload(withRule, ARTICLES, [], ONE);
    assert.deepEqual(payload.predicates, [
      { id: "Remote", label: "Remote" },
      { id: OVER, label: `Fare > ${THRESHOLD_YEN}${OVER_FORMULA}` },
      { id: FROM, label: `Fare >= ${PROHIBITED_FROM_YEN}（交通費 ≥ ${PROHIBITED_FROM_YEN}円）` },
    ]);
    assert.ok(buildPermissionPrompt(payload).user.includes(OVER_FORMULA));
  });

  it("shows the same formula before asking", () => {
    const shown = permissionConsentLines([permissionPayload(withRule, ARTICLES, [], ONE)]);
    assert.ok(
      shown.includes(`    ${OVER}: Fare > ${THRESHOLD_YEN}${OVER_FORMULA}`),
      shown.join("\n"),
    );
  });

  it("sends exactly the id and the label of every property when nothing is compared", () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    const GENERATED = 200;
    Array.from({ length: GENERATED }).forEach(() => {
      const plain = randomFormalization(random);
      const payload = permissionPayload(plain, ARTICLES, [], ONE);
      assert.deepEqual(
        payload.predicates,
        plain.predicates.map(({ id, label }) => ({ id, label })),
      );
    });
  });
});

const readingWith = (when: Literal[]) => ({
  predicates: [],
  permissions: [{ ...mayWorkRemotely, when }],
});

const checkWith = async (when: Literal[]) => {
  const state = stateOf({ formalization: withRule });
  const result = await run(
    "check",
    state,
    { analysis: analyze(withRule) },
    { replies: [readingWith(when)] },
  );
  return { ...result, report: result.lines.slice(result.lines.indexOf(PERMISSIONS_HEADING)) };
};

describe("a permission reusing a sent comparison is searched as a comparison", () => {
  it("does not clash with a prohibition whose threshold it never reaches", async () => {
    const result = await checkWith([lit(OVER, true)]);
    assert.ok(result.sent[0]?.includes(OVER_FORMULA), result.sent[0]);
    assert.ok(
      result.report.some((line) => line.includes("見つかりませんでした")),
      result.output,
    );
    assert.ok(!result.report.some((line) => line.includes("permission1")), result.output);
  });

  it("clashes with a prohibition it overlaps", async () => {
    const result = await checkWith([lit(OVER)]);
    assert.ok(
      result.report.some((line) => line.includes("（permission1）")),
      result.output,
    );
    assert.ok(
      result.report.some((line) => line.includes("（rule1）")),
      result.output,
    );
  });
});
