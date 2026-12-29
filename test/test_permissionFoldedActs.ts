import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { comparisonFormula } from "../src/core/explain.js";
import { PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { savedPermissions } from "../src/core/savedPermissions.js";
import type { Formalization, Permission, Predicate } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { validateFormalization } from "../src/core/validate.js";
import { emptyState } from "../src/core/state.js";
import { verifyStep } from "../src/node/pipeline.js";
import { lit, rule } from "./helpers.js";
import { mayWorkRemotely, run, stateOf, withBlock } from "./permissionsStepFakes.js";
import { deps, fakeIo } from "./pipelineFakes.js";

const REMOTE: Predicate = { id: "Remote", label: "在宅勤務する" };
const FOLDED: Predicate = { id: "Folded", label: "在宅勤務する（交通費が3万円を超える場合）" };
const OVER: Predicate = {
  id: "Over",
  label: "交通費が3万円を超える",
  comparison: { quantity: "Fare", operator: ">", value: 30000 },
};
const FOLDED_TOLD = (permission: string) =>
  `許可 ${permission} の行いの述語 Folded（「${FOLDED.label}」）は、述語 Remote（「在宅勤務する」）に条件を付けた説明に見えます。行いと条件を別の述語に分けてください`;

// The vocabulary of the issue: 第1条 forbids working remotely on a trip over 30000 yen.
const vocabulary = (predicates: Predicate[], rules = [banOver]): Formalization => ({
  entity: "社員",
  predicates,
  quantities: [{ id: "Fare", label: "交通費", unit: "円" }],
  rules,
  assumptions: [{ id: "assume1", description: "高額な出張がある", literals: [lit("Over")] }],
  limitations: [],
});
const banOver = { ...rule("rule1", [lit("Over")], "all", [lit("Remote", true)]), article: "第1条" };
const issue224 = vocabulary([REMOTE, FOLDED, OVER]);

const permitting = (act: string, negated = false, id = "permission1"): Permission => ({
  ...mayWorkRemotely,
  id,
  when: [lit("Over")],
  permits: lit(act, negated),
});

const checkWith = (formalization: Formalization, permissions: Permission[]) =>
  run(
    "check",
    stateOf({ formalization }),
    { analysis: analyze(formalization) },
    { replies: [{ predicates: [], permissions }] },
  );

const clashed = (lines: readonly string[]): boolean =>
  lines.slice(lines.indexOf(PERMISSIONS_HEADING)).some((line) => line.includes("（permission1）"));

describe("a permitted act that is a sent act with a condition folded in", () => {
  [false, true].forEach((negated) => {
    it(`is set aside with a marker naming both acts${negated ? ", negated too" : ""}`, async () => {
      const result = await checkWith(issue224, [permitting("Folded", negated)]);
      const block = result.saves[0]?.block;
      assert.deepEqual(block?.permissions, [], result.output);
      assert.deepEqual(block?.unrepresented, [
        {
          article: mayWorkRemotely.article,
          source: mayWorkRemotely.source,
          reason: FOLDED_TOLD("permission1"),
        },
      ]);
    });
  });

  it("leaves the plain act searched, and the clash found", async () => {
    const result = await checkWith(issue224, [permitting("Remote")]);
    assert.equal(result.saves[0]?.block.permissions.length, 1, result.output);
    assert.ok(clashed(result.lines), result.output);
  });

  it("sets aside only the folded one when a reading has both", async () => {
    const result = await checkWith(issue224, [
      permitting("Remote"),
      permitting("Folded", false, "permission2"),
    ]);
    const block = result.saves[0]?.block;
    assert.deepEqual(
      block?.permissions.map(({ id }) => id),
      ["permission1"],
      result.output,
    );
    assert.deepEqual(
      block?.unrepresented?.map(({ reason }) => reason),
      [FOLDED_TOLD("permission2")],
    );
    assert.ok(clashed(result.lines), result.output);
  });

  it("is set aside even when nothing is compared", async () => {
    const dayTrip = { id: "Folded", label: "在宅勤務する（日帰りの場合）" };
    const plain: Formalization = {
      ...vocabulary([REMOTE, dayTrip, { id: "Over", label: "高額な出張" }]),
      quantities: [],
    };
    const result = await checkWith(plain, [permitting("Folded")]);
    assert.deepEqual(result.saves[0]?.block.permissions, [], result.output);
    assert.equal(result.saves[0]?.block.unrepresented?.length, 1);
  });
});

describe("a saved reading that permits a folded act", () => {
  it("is not used, while the formulas stay usable", () => {
    const state = withBlock(stateOf({ formalization: issue224 }), {
      predicates: [],
      permissions: [permitting("Folded")],
    });
    const found = savedPermissions(state.permissions, {
      sourceDigest: state.sourceDigest,
      formalization: issue224,
      answers: state.answers,
    });
    assert.ok(
      found.kind === "invalid" && found.problems.includes(FOLDED_TOLD("permission1")),
      JSON.stringify(found),
    );
    assert.deepEqual(validateFormalization(issue224), []);
  });
});

describe("the folded-act rule beside the other role rules", () => {
  it("tells only the formula when a folded act's description also copies a formula", async () => {
    const formula = comparisonFormula(issue224, { quantity: "Fare", operator: ">", value: 30000 });
    const copying = { id: "Folded", label: `在宅勤務する（${formula}の場合）` };
    const result = await checkWith(vocabulary([REMOTE, copying, OVER]), [permitting("Folded")]);
    assert.deepEqual(
      result.saves[0]?.block.unrepresented?.map(({ reason }) => reason),
      [
        `許可 permission1 の行いの述語 Folded（「${copying.label}」）に、比較の式「${formula}」が入っています。してよい行いは、式を含まない性質で書いてください`,
      ],
      result.output,
    );
  });

  it("does not let a shorter act the reading made set aside a sent act", async () => {
    const dayTrip = { id: "Folded", label: "在宅勤務する（日帰りの場合）" };
    const sent = vocabulary([dayTrip, OVER]);
    const reading = [{ id: "Remote", label: "在宅勤務する" }];
    const result = await run(
      "check",
      stateOf({ formalization: sent }),
      { analysis: analyze(sent) },
      { replies: [{ predicates: reading, permissions: [permitting("Folded")] }] },
    );
    const block = result.saves[0]?.block;
    assert.equal(block?.permissions.length, 1, result.output);
    assert.equal(block?.unrepresented, undefined);
    const state = withBlock(stateOf({ formalization: sent }), {
      predicates: reading,
      permissions: [permitting("Folded")],
    });
    const found = savedPermissions(state.permissions, {
      sourceDigest: state.sourceDigest,
      formalization: sent,
      answers: state.answers,
    });
    assert.equal(found.kind, "usable", JSON.stringify(found));
  });
});

describe("the folded-act rule and what it reads", () => {
  it("does not look at conditions, even when nothing is compared", async () => {
    const dayTrip = { id: "Folded", label: "在宅勤務する（日帰りの場合）" };
    const plain: Formalization = {
      ...vocabulary([REMOTE, dayTrip, { id: "Over", label: "高額な出張" }]),
      quantities: [],
    };
    const inWhen = { ...permitting("Remote"), when: [lit("Folded")] };
    const result = await checkWith(plain, [inWhen]);
    assert.equal(result.saves[0]?.block.permissions.length, 1, result.output);
  });

  it("finds folded acts in the formulas alone, whatever quantities the reading adds", async () => {
    const high: Predicate = { ...OVER, label: "交通費が高い" };
    const pay = { id: "Remote", label: "支給する" };
    const folded = { id: "Folded", label: "支給する（交通費が高い）" };
    const sent = vocabulary([pay, folded, high]);
    const addsName = { id: "High", label: "交通費が高い", unit: "円" };
    const result = await run(
      "check",
      stateOf({ formalization: sent }),
      { analysis: analyze(sent) },
      {
        replies: [{ predicates: [], quantities: [addsName], permissions: [permitting("Folded")] }],
      },
    );
    const block = result.saves[0]?.block;
    assert.deepEqual(block?.permissions, [], result.output);
    assert.equal(block?.unrepresented?.length, 1);
    const state = withBlock(stateOf({ formalization: sent }), {
      predicates: [],
      quantities: [addsName],
      permissions: [permitting("Folded")],
    });
    const found = savedPermissions(state.permissions, {
      sourceDigest: state.sourceDigest,
      formalization: sent,
      answers: state.answers,
    });
    assert.equal(found.kind, "invalid", JSON.stringify(found));
  });
});

const printedBy = async (formalization: Formalization): Promise<string[]> => {
  const io = fakeIo();
  await verifyStep({ ...emptyState("規程.txt"), formalization }, deps({ io, runLean: null }));
  return io.lines;
};

const WARNING = `注意: 述語 Folded「${FOLDED.label}」は、述語 Remote「在宅勤務する」に条件を付けた説明に見えます。別の述語として調べるため、ぶつかりを見落とすことがあります。`;

describe("rules that split one act in two", () => {
  // 第2条 then requires working remotely on the same trips, under the folded name.
  const requireFolded = {
    ...rule("rule2", [lit("Over")], "all", [lit("Folded")]),
    article: "第2条",
  };
  const requireRemote = {
    ...rule("rule2", [lit("Over")], "all", [lit("Remote")]),
    article: "第2条",
  };

  it("are warned about in the result, offline, with the count unchanged", async () => {
    const split = vocabulary([REMOTE, FOLDED, OVER], [banOver, requireFolded]);
    const lines = await printedBy(split);
    assert.ok(lines.includes(WARNING), lines.join("\n"));
    assert.ok(lines.includes("結果: 式にした範囲では、矛盾は見つかりませんでした。"));
    assert.equal(analyze(split).conflicts.length, 0);
  });

  it("are not warned about once the act is one, and the conflict shows", async () => {
    const one = vocabulary([REMOTE, OVER], [banOver, requireRemote]);
    const lines = await printedBy(one);
    assert.ok(!lines.some((line) => line.startsWith("注意: 述語")), lines.join("\n"));
    assert.ok(lines.some((line) => line.startsWith("結果: 式にした範囲で、矛盾が 1 件")));
  });
});

// 第1条 forbids paying the fare on a costly trip; 第2条 allows it. The bracket names the quantity only.
const payingFare = (comparisonLabel: string, quantity: string, act: string): Formalization => ({
  ...vocabulary(
    [
      { id: "Pay", label: "支給する" },
      { id: "PayFare", label: act },
      { ...OVER, label: comparisonLabel },
    ],
    [{ ...rule("rule1", [lit("Over")], "all", [lit("PayFare", true)]), article: "第1条" }],
  ),
  quantities: [{ id: "Fare", label: quantity, unit: "円" }],
});

describe("an act that only names a quantity in brackets", () => {
  const cases = [
    {
      name: "a comparison described as the bracketed name",
      vocabulary: payingFare("（交通費）", "交通費", "支給する（交通費）"),
    },
    {
      name: "a comparison inside a longer quantity name",
      vocabulary: payingFare("交通費", "海外交通費", "支給する（海外交通費）"),
    },
    {
      name: "a symbol outside the basic plane beside the name",
      vocabulary: payingFare("交通費💰", "交通費", "支給する（交通費💰）"),
    },
    {
      name: "a comparison inside a quantity name that opens with a bracket",
      vocabulary: payingFare("交通費", "（交通費", "支給する（交通費の精算）"),
    },
  ];
  cases.forEach(({ name, vocabulary: formalization }) => {
    it(`keeps its permission searched and saved, with no warning: ${name}`, async () => {
      const result = await checkWith(formalization, [permitting("PayFare")]);
      assert.ok(clashed(result.lines), result.output);
      const block = result.saves[0]?.block;
      assert.equal(block?.permissions.length, 1, result.output);
      const state = withBlock(stateOf({ formalization }), {
        predicates: [],
        permissions: [permitting("PayFare")],
      });
      const found = savedPermissions(state.permissions, {
        sourceDigest: state.sourceDigest,
        formalization,
        answers: state.answers,
      });
      assert.equal(found.kind, "usable", JSON.stringify(found));
      const lines = await printedBy(formalization);
      assert.ok(!lines.some((line) => line.startsWith("注意: 述語")), lines.join("\n"));
    });
  });
});
