import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { noReplyProblems } from "../src/core/permissionExtraction.js";
import { savedPermissions } from "../src/core/savedPermissions.js";
import { sentDescriptionCollisions } from "../src/core/sentDescriptions.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import type { State } from "../src/core/state.js";
import { extractPermissions, PERMISSIONS_SEND_QUESTION } from "../src/node/permissionsExtract.js";
import { lit, rule } from "./helpers.js";
import { type WrittenReply } from "./permissionReplies.js";
import { mayWorkRemotely, notice, run, stateOf, withBlock } from "./permissionsStepFakes.js";
import { comparedFormalization, compared } from "./quantityHelpers.js";

const THRESHOLD_YEN = 30000;
const PROHIBITED_FROM_YEN = 50000;
const OVER = "FareOver30000";
// Exactly how the compared OVER is described to the model.
const OVER_SENT = `Fare > ${THRESHOLD_YEN}（交通費 > ${THRESHOLD_YEN}円）`;
const COLLISION = `述語 ${OVER} と Copy は、式を添えて送る説明が同じ「${OVER_SENT}」になります。`;

const withRule: Formalization = comparedFormalization(
  ["Remote"],
  [compared(OVER, ">", THRESHOLD_YEN), compared("FareFrom", ">=", PROHIBITED_FROM_YEN)],
  [{ ...rule("rule1", [lit("FareFrom")], "all", [lit("Remote", true)]), article: "第1条" }],
);

const withOrdinaryCopy = (label: string): Formalization => ({
  ...withRule,
  predicates: [...withRule.predicates, { id: "Copy", label }],
});

const reading = (when: Literal[], predicates: WrittenReply["predicates"] = []) => ({
  predicates,
  permissions: [{ ...mayWorkRemotely, when }],
});

const checkWith = async (state: State, reply: WrittenReply) => {
  const formalization = state.formalization ?? withRule;
  return run("check", state, { analysis: analyze(formalization) }, { replies: [reply] });
};

type Calls = { generate: number; confirm: number; print: number };

const extractAlone = (formalization: Formalization, calls: Calls) =>
  extractPermissions(
    formalization,
    { articles: splitArticles("第1条 甲。"), answers: [] },
    {
      generate: async () => {
        calls.generate += 1;
        throw new Error("送らない");
      },
      permissionsGate: { kind: "none" },
    },
    {
      print: () => {
        calls.print += 1;
      },
      confirm: async () => {
        calls.confirm += 1;
        return true;
      },
      choose: async () => {
        throw new Error("選ばせない");
      },
      input: async () => {
        throw new Error("入力させない");
      },
    },
  );

describe("a vocabulary that would send one description twice is never sent", () => {
  it("refuses an ordinary property described as a comparison is sent, asking nothing", async () => {
    const formalization = withOrdinaryCopy(OVER_SENT);
    const result = await checkWith(stateOf({ formalization }), reading([lit("Copy", true)]));
    assert.deepEqual(result.sent, []);
    assert.deepEqual(result.saves, []);
    assert.ok(!result.asked.includes(PERMISSIONS_SEND_QUESTION));
    assert.ok(result.output.includes(notice("unusableBasis")), result.output);
    assert.ok(result.output.includes(COLLISION), result.output);
  });

  it("refuses it before consent when the extraction is called on its own", async () => {
    const calls = { generate: 0, confirm: 0, print: 0 };
    const extracted = await extractAlone(withOrdinaryCopy(OVER_SENT), calls);
    assert.equal(extracted.kind, "failed");
    assert.ok(extracted.kind === "failed" && extracted.problems[0]?.startsWith(COLLISION));
    assert.deepEqual(calls, { generate: 0, confirm: 0, print: 0 });
  });

  it("refuses two plain properties with one description before consent, on its own", async () => {
    const calls = { generate: 0, confirm: 0, print: 0 };
    const extracted = await extractAlone(withOrdinaryCopy("Remote"), calls);
    assert.ok(
      extracted.kind === "failed" && extracted.problems[0]?.startsWith("述語の説明「Remote」"),
      JSON.stringify(extracted),
    );
    assert.deepEqual(calls, { generate: 0, confirm: 0, print: 0 });
  });

  it("refuses on purpose even where the ids alone would keep the two apart", async () => {
    // The model reads descriptions, not the solver's ids; no attempt is made to judge which
    // identical descriptions it could still tell apart.
    const formalization = withOrdinaryCopy(` ${OVER_SENT} `);
    const result = await checkWith(stateOf({ formalization }), reading([lit(OVER, true)]));
    assert.deepEqual(result.sent, []);
  });

  it("sends and saves a vocabulary whose descriptions all differ", async () => {
    const formalization = withOrdinaryCopy("交通費が3万円を超える（言い換え）");
    const result = await checkWith(stateOf({ formalization }), reading([lit(OVER, true)]));
    assert.equal(result.sent.length, 1);
    assert.equal(result.saves.length, 1);
  });

  it("still refuses a newly declared property that copies the sent description", async () => {
    const copy = reading([lit("Copy", true)], [{ id: "Copy", label: OVER_SENT }]);
    const result = await checkWith(stateOf({ formalization: withRule }), copy);
    assert.equal(result.sent.length, 1);
    assert.deepEqual(result.saves, []);
    assert.ok(result.output.includes(COLLISION), result.output);
  });
});

describe("how colliding descriptions are told", () => {
  it("tells a pair whose plain descriptions already agree only once, as sameDescriptions", () => {
    const twin = {
      id: "FareOver30000Twin",
      label: `Fare > ${THRESHOLD_YEN}`,
      comparison: { quantity: "Fare", operator: ">" as const, value: THRESHOLD_YEN },
    };
    const problems = noReplyProblems({ ...withRule, predicates: [...withRule.predicates, twin] });
    assert.equal(problems.filter((line) => line.startsWith("述語の説明「")).length, 1);
    assert.equal(problems.filter((line) => line.includes("式を添えて送る説明が同じ")).length, 0);
  });

  it("tells many copies of one description once, not once per pair", () => {
    const COPIES = 40;
    const copies = Array.from({ length: COPIES }, (_unused, index) => ({
      id: `Copy${index}`,
      label: OVER_SENT,
    }));
    assert.equal(sentDescriptionCollisions(withRule, copies).length, 1);
    assert.equal(
      sentDescriptionCollisions(
        { ...withRule, predicates: [...withRule.predicates, ...copies] },
        [],
      ).length,
      1,
    );
  });
});

const collidingBlock = {
  predicates: [{ id: "Copy", label: OVER_SENT }],
  permissions: [{ ...mayWorkRemotely, when: [lit("Copy", true)] }],
};
const validBlock = {
  predicates: [],
  permissions: [{ ...mayWorkRemotely, when: [lit(OVER, true)] }],
};

describe("saved permissions whose descriptions collide are not reused", () => {
  const base = stateOf({ formalization: withRule });
  const basisOf = (state: State) => ({
    sourceDigest: state.sourceDigest,
    answers: state.answers,
    formalization: state.formalization ?? withRule,
  });

  it("loads a colliding block with a matching digest as invalid, beside a usable one", () => {
    const colliding = withBlock(base, collidingBlock);
    const found = savedPermissions(colliding.permissions, basisOf(colliding));
    assert.equal(found.kind, "invalid");
    assert.ok(
      found.kind === "invalid" && found.problems.some((line) => line.startsWith(COLLISION)),
    );
    const valid = withBlock(base, validBlock);
    assert.equal(savedPermissions(valid.permissions, basisOf(valid)).kind, "usable");
  });

  it("says why when the user declines to read it again", async () => {
    const formalization = withRule;
    const declined = await run(
      "check",
      withBlock(base, collidingBlock),
      { analysis: analyze(formalization) },
      { agrees: false },
    );
    assert.ok(declined.output.includes(notice("invalid")), declined.output);
    assert.ok(declined.output.includes(COLLISION), declined.output);
    assert.deepEqual(declined.sent, []);
  });

  it("asks again before sending for the colliding block, and reuses the valid one", async () => {
    const again = await checkWith(withBlock(base, collidingBlock), validBlock);
    assert.ok(again.asked.includes(PERMISSIONS_SEND_QUESTION));
    assert.equal(again.sent.length, 1);
    assert.equal(again.saves.length, 1);
    const reused = await checkWith(withBlock(base, validBlock), validBlock);
    assert.deepEqual(reused.asked, []);
    assert.deepEqual(reused.sent, []);
  });
});
