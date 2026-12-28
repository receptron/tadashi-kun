import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { mergePermissionReplies, type PermissionReply } from "../src/core/permissionExtraction.js";
import { PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { savedPermissions } from "../src/core/savedPermissions.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, rule } from "./helpers.js";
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

const withPlain = (base: Formalization, ...plain: { id: string; label: string }[]) => ({
  ...base,
  predicates: [...base.predicates, ...plain],
});

const checkWith = (reply: PermissionReply, formalization: Formalization) =>
  run(
    "check",
    stateOf({ formalization }),
    { analysis: analyze(formalization) },
    {
      replies: [reply],
    },
  );

const refused = async (reply: PermissionReply, formalization = withRule): Promise<void> => {
  const result = await checkWith(reply, formalization);
  assert.deepEqual(result.saves, []);
  assert.ok(result.output.includes(TOUCHES), result.output);
};

const accepted = async (reply: PermissionReply, formalization = withRule): Promise<void> => {
  const result = await checkWith(reply, formalization);
  assert.equal(result.saves.length, 1, result.output);
  assert.ok(!result.output.includes(TOUCHES), result.output);
};

const using = (when: Literal[]): PermissionReply => ({
  predicates: [],
  permissions: [{ ...mayWorkRemotely, when }],
});

const loaded = (formalization: Formalization, reply: PermissionReply) => {
  const state = withBlock(stateOf({ formalization }), reply);
  return savedPermissions(state.permissions, {
    sourceDigest: state.sourceDigest,
    answers: state.answers,
    formalization: state.formalization ?? formalization,
  });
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

  it("refuses one used as it is, not only negated", () =>
    refused(declaring("交通費が3万円を超える", [lit("New")])));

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

  it("accepts a new act that names no quantity", () =>
    accepted({
      predicates: [{ id: "Travel", label: "出張する" }],
      permissions: [{ ...mayWorkRemotely, when: [], permits: lit("Travel") }],
    }));

  it("accepts a sent act that names a quantity", () =>
    accepted(
      { predicates: [], permissions: [{ ...mayWorkRemotely, when: [], permits: lit("Claim") }] },
      withPlain(withRule, { id: "Claim", label: "交通費を精算する" }),
    ));

  it("accepts the sent comparison and its negation", async () => {
    await accepted({ predicates: [], permissions: [{ ...mayWorkRemotely, when: [lit(OVER)] }] });
    await accepted({
      predicates: [],
      permissions: [{ ...mayWorkRemotely, when: [lit(OVER, true)] }],
    });
  });
});

describe("a sent plain property that names a quantity is refused in a condition too", () => {
  const copy = withPlain(withRule, { id: "Copy", label: "交通費 > 30000円" });

  it("refuses the formula written as a sent plain property, and does not reuse it saved", async () => {
    await refused(using([lit("Copy", true)]), copy);
    const found = loaded(copy, using([lit("Copy", true)]));
    assert.ok(found.kind === "invalid" && found.problems.some((line) => line.includes(TOUCHES)));
  });

  it("refuses a quantity no comparison uses yet", async () => {
    const days = {
      ...withPlain(withRule, { id: "Long", label: "日数 ≥ 7日" }),
      quantities: [...(withRule.quantities ?? []), { id: "Days", label: "日数", unit: "日" }],
    };
    await refused(declaring("日数 ≤ 5日", [lit("New")]), days);
    await refused(using([lit("Long")]), days);
  });

  it("accepts a sent plain property that names no quantity", () =>
    accepted(
      using([lit("Approved")]),
      withPlain(withRule, { id: "Approved", label: "部長の承認がある" }),
    ));

  it("checks nothing when nothing is compared", () => {
    const plainOnly: Formalization = {
      ...formalizationOf(["Remote"], [rule("rule1", [], "all", [lit("Remote", true)])]),
      quantities: [{ id: "Fare", label: "交通費", unit: "円" }],
    };
    return accepted(declaring("交通費の領収書がある"), plainOnly);
  });

  it("tells a property used many times once", () => {
    const REPEATS = 100;
    const repeated = {
      predicates: [{ id: "New", label: "交通費が3万円を超える" }],
      permissions: [
        { ...mayWorkRemotely, when: Array.from({ length: REPEATS }, () => lit("New")) },
        { ...mayWorkRemotely, id: "permission2", when: [lit("New", true)] },
      ],
    };
    const merged = mergePermissionReplies(withRule, [splitArticles("第2条 乙。")], [repeated]);
    assert.ok(!merged.ok);
    const told = merged.problems.filter((line) => line.includes(TOUCHES));
    assert.equal(told.length, 1);
    assert.ok(told[0]?.startsWith("許可 permission1 の条件"), told[0]);
  });
});

// 「交通費が3万円を超えるなら在宅勤務をしてもよい。」 beside 第1条, which forbids it on such a trip.
const actOnly = comparedFormalization(
  ["Remote"],
  [compared(OVER, ">", 30000)],
  [{ ...rule("rule1", [lit(OVER)], "all", [lit("Remote", true)]), article: "第1条" }],
);
const actFixture: Formalization = {
  ...actOnly,
  predicates: actOnly.predicates.map((predicate) =>
    predicate.id === "Remote"
      ? { ...predicate, label: "在宅勤務する" }
      : predicate.id === OVER
        ? { ...predicate, label: "高額" }
        : predicate,
  ),
};
const ACT_COPY = "在宅勤務する（交通費 > 30000円）";
const COPIED_ACT = "に、比較の式「交通費 > 30000円」が入っています";
const NEW_ACT_NAMES = "は、新しく作った述語で、量「交通費」に触れています";
const actReply = (permits: Literal, predicates = [{ id: "New", label: ACT_COPY }]) => ({
  predicates,
  permissions: [{ ...mayWorkRemotely, when: [lit(OVER)], permits }],
});

describe("an act may not carry a sent formula", () => {
  it("refuses a new act that copies the formula, and does not reuse it saved", async () => {
    const result = await checkWith(actReply(lit("New")), actFixture);
    assert.deepEqual(result.saves, []);
    assert.ok(result.output.includes(COPIED_ACT), result.output);
    const found = loaded(actFixture, actReply(lit("New")));
    assert.ok(found.kind === "invalid" && found.problems.some((line) => line.includes(COPIED_ACT)));
  });

  it("refuses it negated, and as a sent plain property", async () => {
    const negated = await checkWith(actReply(lit("New", true)), actFixture);
    assert.ok(negated.output.includes(COPIED_ACT), negated.output);
    const sent = withPlain(actFixture, { id: "Copied", label: ACT_COPY });
    const reused = await checkWith(actReply(lit("Copied"), []), sent);
    assert.ok(reused.output.includes(COPIED_ACT), reused.output);
  });

  it("refuses a copy spaced differently, and does not reuse it saved", async () => {
    const tight = actReply(lit("New"), [{ id: "New", label: "在宅勤務する（交通費>30000円）" }]);
    const result = await checkWith(tight, actFixture);
    assert.deepEqual(result.saves, []);
    assert.ok(result.output.includes(COPIED_ACT), result.output);
    const found = loaded(actFixture, tight);
    assert.ok(found.kind === "invalid" && found.problems.some((line) => line.includes(COPIED_ACT)));
  });

  it("refuses a new act that names the quantity, in a condition folded into it or not", async () => {
    const folded = "在宅勤務する（交通費が3万円を超える場合）";
    const result = await checkWith(
      actReply(lit("New"), [{ id: "New", label: folded }]),
      actFixture,
    );
    assert.deepEqual(result.saves, []);
    assert.ok(result.output.includes(NEW_ACT_NAMES), result.output);
    // Refused on purpose though safe: from the words alone a folded condition cannot be told from
    // an act. A later change marks such a permission as one that could not be represented.
    const claim = actReply(lit("Claim"), [{ id: "Claim", label: "交通費を精算する" }]);
    const refusedClaim = await checkWith(claim, actFixture);
    assert.deepEqual(refusedClaim.saves, []);
    assert.ok(refusedClaim.output.includes(NEW_ACT_NAMES), refusedClaim.output);
  });

  it("refuses a sent act negated whose formula is spaced differently, and the save", async () => {
    const sent = withPlain(actFixture, { id: "Copied", label: "在宅勤務する（交通費>30000円）" });
    const reply = actReply(lit("Copied", true), []);
    const result = await checkWith(reply, sent);
    assert.deepEqual(result.saves, []);
    assert.ok(result.output.includes(COPIED_ACT), result.output);
    const found = loaded(sent, reply);
    assert.ok(found.kind === "invalid" && found.problems.some((line) => line.includes(COPIED_ACT)));
  });

  it("still finds the clash for the act as sent", async () => {
    const result = await checkWith(actReply(lit("Remote"), []), actFixture);
    assert.equal(result.saves.length, 1, result.output);
    const report = result.lines.slice(result.lines.indexOf(PERMISSIONS_HEADING));
    assert.ok(
      report.some((line) => line.includes("（permission1）")),
      result.output,
    );
    assert.ok(
      report.some((line) => line.includes("（rule1）")),
      result.output,
    );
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
