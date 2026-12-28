import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { mergePermissionReplies } from "../src/core/permissionExtraction.js";
import { PERMISSION_NOTICES, PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { savedPermissions } from "../src/core/savedPermissions.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { fullReply, writtenBlock, type WrittenReply } from "./permissionReplies.js";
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

const declaring = (label: string, when: Literal[] = [lit("New", true)]): WrittenReply => ({
  predicates: [{ id: "New", label }],
  permissions: [{ ...mayWorkRemotely, when }],
});

const withPlain = (base: Formalization, ...plain: { id: string; label: string }[]) => ({
  ...base,
  predicates: [...base.predicates, ...plain],
});

const checkWith = (reply: WrittenReply, formalization: Formalization) =>
  run(
    "check",
    stateOf({ formalization }),
    { analysis: analyze(formalization) },
    {
      replies: [reply],
    },
  );

// The one permission is saved as one that could not be represented, and said so with its rule.
const setAside = async (
  reply: WrittenReply,
  formalization = withRule,
  says = TOUCHES,
): Promise<void> => {
  const result = await checkWith(reply, formalization);
  const block = result.saves[0]?.block;
  assert.equal(result.saves.length, 1, result.output);
  assert.deepEqual(block?.permissions, [], result.output);
  assert.ok(
    block?.unrepresented?.some((marked) => marked.reason.includes(says)),
    JSON.stringify(block),
  );
  assert.ok(result.output.includes(PERMISSION_NOTICES.unrepresented), result.output);
  assert.ok(result.output.includes(says), result.output);
};

const mergedAlone = (formalization: Formalization, reply: WrittenReply) =>
  mergePermissionReplies(formalization, [splitArticles("第2条 乙。")], [fullReply(reply)]);

const accepted = async (reply: WrittenReply, formalization = withRule): Promise<void> => {
  const result = await checkWith(reply, formalization);
  assert.equal(result.saves.length, 1, result.output);
  assert.ok(!result.output.includes(TOUCHES), result.output);
  assert.equal(result.saves[0]?.block.unrepresented, undefined, result.output);
};

const using = (when: Literal[]): WrittenReply => ({
  predicates: [],
  permissions: [{ ...mayWorkRemotely, when }],
});

const loaded = (formalization: Formalization, reply: WrittenReply) => {
  const state = withBlock(stateOf({ formalization }), writtenBlock(reply));
  return savedPermissions(state.permissions, {
    sourceDigest: state.sourceDigest,
    answers: state.answers,
    formalization: state.formalization ?? formalization,
  });
};

describe("a new condition that names a compared quantity is set aside", () => {
  ["交通費 > 30000円", "（交通費 > 30000円）", "高額 （交通費 > 30000円）"].forEach((label) => {
    it(`refuses a copy of the formula: ${label}`, () => setAside(declaring(label)));
  });

  it("sets aside a paraphrase that names the quantity", () =>
    setAside(declaring("交通費が3万円を超える")));

  it("sets aside, on purpose, a condition that only mentions the quantity", () =>
    // Safe here, but whether a new property restates a comparison cannot be told from its words.
    setAside(declaring("交通費の領収書がある")));

  it("sets aside one used as it is, not only negated", () =>
    setAside(declaring("交通費が3万円を超える", [lit("New")])));

  it("sets aside one whose formula names a quantity that has no declared name", () => {
    const unnamed = { ...withRule, quantities: [] };
    const merged = mergedAlone(unnamed, declaring("Fare > 30000 の出張"));
    assert.ok(
      merged.ok &&
        merged.block.unrepresented?.some((marked) => marked.reason.includes("量「Fare > 30000」")),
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

describe("a sent plain property that names a quantity is set aside in a condition too", () => {
  const copy = withPlain(withRule, { id: "Copy", label: "交通費 > 30000円" });

  it("sets aside the formula written as a sent plain property, and does not reuse it saved", async () => {
    await setAside(using([lit("Copy", true)]), copy);
    const found = loaded(copy, using([lit("Copy", true)]));
    assert.ok(found.kind === "invalid" && found.problems.some((line) => line.includes(TOUCHES)));
  });

  it("sets aside a quantity no comparison uses yet", async () => {
    const days = {
      ...withPlain(withRule, { id: "Long", label: "日数 ≥ 7日" }),
      quantities: [...(withRule.quantities ?? []), { id: "Days", label: "日数", unit: "日" }],
    };
    await setAside(declaring("日数 ≤ 5日", [lit("New")]), days);
    await setAside(using([lit("Long")]), days);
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
    const merged = mergedAlone(withRule, repeated);
    assert.ok(merged.ok, JSON.stringify(merged));
    const reasons = (merged.block.unrepresented ?? []).map((marked) => marked.reason);
    assert.equal(reasons.length, 2);
    assert.equal(reasons[0]?.split(TOUCHES).length, 2, reasons[0]);
    assert.ok(reasons[0]?.startsWith("許可 permission1 の条件"), reasons[0]);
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
  it("sets aside a new act that copies the formula, and does not reuse it saved", async () => {
    await setAside(actReply(lit("New")), actFixture, COPIED_ACT);
    const found = loaded(actFixture, actReply(lit("New")));
    assert.ok(found.kind === "invalid" && found.problems.some((line) => line.includes(COPIED_ACT)));
  });

  it("sets aside it negated, and as a sent plain property", async () => {
    await setAside(actReply(lit("New", true)), actFixture, COPIED_ACT);
    const sent = withPlain(actFixture, { id: "Copied", label: ACT_COPY });
    await setAside(actReply(lit("Copied"), []), sent, COPIED_ACT);
  });

  it("sets aside a copy spaced differently, and does not reuse it saved", async () => {
    const tight = actReply(lit("New"), [{ id: "New", label: "在宅勤務する（交通費>30000円）" }]);
    await setAside(tight, actFixture, COPIED_ACT);
    const found = loaded(actFixture, tight);
    assert.ok(found.kind === "invalid" && found.problems.some((line) => line.includes(COPIED_ACT)));
  });

  it("sets aside a new act that names the quantity, in a condition folded into it or not", async () => {
    const folded = "在宅勤務する（交通費が3万円を超える場合）";
    await setAside(actReply(lit("New"), [{ id: "New", label: folded }]), actFixture, NEW_ACT_NAMES);
    // Set aside on purpose though safe: from the words alone a folded condition cannot be told
    // from an act.
    const claim = actReply(lit("Claim"), [{ id: "Claim", label: "交通費を精算する" }]);
    await setAside(claim, actFixture, NEW_ACT_NAMES);
  });

  it("sets aside a sent act negated whose formula is spaced differently", async () => {
    const sent = withPlain(actFixture, { id: "Copied", label: "在宅勤務する（交通費>30000円）" });
    const reply = actReply(lit("Copied", true), []);
    await setAside(reply, sent, COPIED_ACT);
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
      writtenBlock(declaring("交通費が3万円を超える")),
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
