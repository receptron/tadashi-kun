import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { mergePermissionReplies } from "../src/core/permissionExtraction.js";
import { PERMISSION_NOTICES, PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { savedPermissions } from "../src/core/savedPermissions.js";
import type { Formalization, Literal, Permission, Unrepresented } from "../src/core/schema.js";
import { splitSections } from "../src/core/sections.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { fullReply, type WrittenReply } from "./permissionReplies.js";
import { mayWorkRemotely, notice, run, stateOf, TEXT, withBlock } from "./permissionsStepFakes.js";
import { comparedFormalization, compared } from "./quantityHelpers.js";

const OVER = "FareOver30000";
const TOUCHES = "に触れています。";

// 第1条 forbids working remotely on any trip over 30000 yen.
const withRule: Formalization = comparedFormalization(
  ["Remote"],
  [compared(OVER, ">", 30000)],
  [{ ...rule("rule1", [lit(OVER)], "all", [lit("Remote", true)]), article: "第1条" }],
);

const receipt = { id: "Receipt", label: "交通費の領収書がある" };
const smallFare: Unrepresented = {
  article: "第2条",
  source: "交通費が1万円以下なら、在宅勤務をしてもよい。",
  reason: "1万円以下という比較が、送られた述語にありません",
};
const permitting = (when: Literal[], id = "permission1"): Permission => ({
  ...mayWorkRemotely,
  id,
  when,
});

const markerLines = (...items: Unrepresented[]): string[] => [
  `  ${PERMISSION_NOTICES.unrepresented}`,
  ...items.flatMap((item) => [`    ${item.article}「${item.source}」`, `      ${item.reason}`]),
];

const reportOf = (lines: string[]): string[] => lines.slice(lines.indexOf(PERMISSIONS_HEADING));

const checkWith = (reply: WrittenReply, formalization = withRule) =>
  run(
    "check",
    stateOf({ formalization }),
    { analysis: analyze(formalization) },
    { replies: [reply] },
  );

describe("a property declared twice", () => {
  it("with one label in one reply is one property, and its permission is set aside", async () => {
    const result = await checkWith({
      predicates: [receipt, receipt],
      permissions: [
        { ...permitting([lit("Receipt")]), source: "領収書があれば在宅勤務をしてもよい。" },
      ],
    });
    assert.deepEqual(result.saves, [
      {
        expected: result.saves[0]?.expected ?? "",
        block: {
          predicates: [receipt],
          permissions: [],
          unrepresented: [
            {
              article: "第2条",
              source: "領収書があれば在宅勤務をしてもよい。",
              reason:
                "許可 permission1 の条件の述語 Receipt（「交通費の領収書がある」）は、量「交通費」に触れています。量の比較は、送った比較の述語かその否定で書いてください",
            },
          ],
        },
      },
    ]);
  });

  it("with two labels in one reply refuses the whole reading", async () => {
    const result = await checkWith({
      predicates: [receipt, { ...receipt, label: "領収書がある" }],
      permissions: [permitting([lit(OVER)])],
    });
    assert.deepEqual(result.saves, []);
    assert.deepEqual(reportOf(result.lines), [
      PERMISSIONS_HEADING,
      `  ${notice("failed")}`,
      "    述語 Receipt の説明が区切りによって違います（「交通費の領収書がある」と「領収書がある」）",
    ]);
  });

  it("once in each of two sections is the same property, and is kept", () => {
    const approved = { id: "Approved", label: "部長の承認がある" };
    const articles = splitArticles(TEXT);
    const merged = mergePermissionReplies(
      withRule,
      [articles.slice(0, 1), articles.slice(1)],
      [
        fullReply({ predicates: [approved], permissions: [] }),
        fullReply({ predicates: [approved], permissions: [permitting([lit("Approved")])] }),
      ],
    );
    assert.ok(merged.ok, JSON.stringify(merged));
    assert.deepEqual(merged.block.predicates, [approved]);
  });
});

describe("a permission id used twice, once by a permission that would be set aside", () => {
  it("refuses the whole reading and tells only the repeated id", async () => {
    const result = await checkWith({
      predicates: [receipt],
      permissions: [permitting([lit("Receipt")]), permitting([lit(OVER)])],
    });
    assert.deepEqual(result.saves, []);
    assert.deepEqual(reportOf(result.lines), [
      PERMISSIONS_HEADING,
      `  ${notice("failed")}`,
      "    許可 permission1 が二つあります",
    ]);
  });
});

describe("the count and the marker on every path", () => {
  const withMarker = { predicates: [], permissions: [permitting([lit(OVER)])] };

  it("counts what was represented when formalize reads and saves", async () => {
    const result = await run(
      "formalize",
      stateOf({ formalization: withRule }),
      {},
      { replies: [{ ...withMarker, unrepresented: [smallFare] }] },
    );
    assert.deepEqual(reportOf(result.lines), [
      PERMISSIONS_HEADING,
      "  許可を読み取り、答えのファイルに保存しました（式に表せた許可は 1 個）。",
      ...markerLines(smallFare),
    ]);
  });

  it("keeps the plain count when nothing was set aside", async () => {
    const result = await run(
      "formalize",
      stateOf({ formalization: withRule }),
      {},
      { replies: [withMarker] },
    );
    assert.deepEqual(reportOf(result.lines), [
      PERMISSIONS_HEADING,
      "  許可を 1 個読み取り、答えのファイルに保存しました。",
    ]);
  });

  it("tells the represented count, the neutral marker and the unsaved file, word for word", async () => {
    const result = await run(
      "formalize",
      stateOf({ formalization: withRule }),
      {},
      { replies: [{ ...withMarker, unrepresented: [smallFare] }], saved: "changed" },
    );
    assert.deepEqual(reportOf(result.lines), [
      "許可と禁止のぶつかり（--permissions。警告で、結果と終了値には数えません）:",
      "  許可を読み取りました（式に表せた許可は 1 個）。",
      "  式に表せなかった次の許可は、ぶつかりの検査の対象外です。",
      "    第2条「交通費が1万円以下なら、在宅勤務をしてもよい。」",
      "      1万円以下という比較が、送られた述語にありません",
      "  調べている間に答えのファイルが書き換えられたため、読み取った許可は保存していません（この手順ではファイルを入れ替えていません）。",
    ]);
  });

  it("says only the marker, never none found, when nothing was represented", async () => {
    const markerOnly = { predicates: [], permissions: [], unrepresented: [smallFare] };
    const checked = await checkWith(markerOnly);
    assert.deepEqual(reportOf(checked.lines), [PERMISSIONS_HEADING, ...markerLines(smallFare)]);
    const counted = await run(
      "formalize",
      stateOf({ formalization: withRule }),
      {},
      { replies: [markerOnly] },
    );
    assert.deepEqual(reportOf(counted.lines), [
      PERMISSIONS_HEADING,
      "  許可を読み取り、答えのファイルに保存しました（式に表せた許可は 0 個）。",
      ...markerLines(smallFare),
    ]);
  });
});

describe("the marker after a skipped search", () => {
  it("is told after the search is skipped for rules in conflict", async () => {
    const torn = formalizationOf(
      ["Remote", "Training"],
      [
        rule("rule1", [lit("Training")], "all", [lit("Remote", true)]),
        rule("rule2", [lit("Training")], "all", [lit("Remote")]),
      ],
      [[lit("Training")]],
    );
    const state = withBlock(stateOf({ formalization: torn }), {
      predicates: [],
      permissions: [mayWorkRemotely],
      unrepresented: [smallFare],
    });
    const result = await run("check", state, { analysis: analyze(torn) });
    assert.deepEqual(reportOf(result.lines), [
      PERMISSIONS_HEADING,
      `  ${notice("allConflicting")}`,
      ...markerLines(smallFare),
    ]);
  });
});

const longArticles = splitArticles(
  [
    `第1条 ${"研修中は在宅勤務をしてはならない。".repeat(300)}`,
    `第2条 ${"在宅勤務をしてもよい。".repeat(300)}`,
  ].join("\n"),
);
const ROLE_REASON =
  "許可 s1_permission1 の条件の述語 Receipt（「交通費の領収書がある」）は、量「交通費」に触れています。量の比較は、送った比較の述語かその否定で書いてください";
const byRole: Unrepresented = {
  article: "第1条",
  source: "領収書があれば在宅勤務をしてもよい。",
  reason: ROLE_REASON,
};
const byModel: Unrepresented = { ...smallFare, source: "1万円以下なら在宅勤務をしてもよい。" };
const sectionReplies: WrittenReply[] = [
  {
    predicates: [receipt],
    permissions: [{ ...permitting([lit("Receipt")]), article: "第1条", source: byRole.source }],
  },
  {
    predicates: [],
    permissions: [{ ...permitting([lit(OVER)]), source: "高額でも在宅勤務をしてもよい。" }],
    unrepresented: [byModel],
  },
];

describe("two sections with markers from the model and from the rules", () => {
  it("keeps both markers with their own sources, and the clash of the one kept", async () => {
    assert.equal(splitSections(longArticles).length, 2);
    const state = stateOf({ formalization: withRule });
    const analysis = analyze(withRule);
    const result = await run(
      "check",
      state,
      { articles: longArticles, analysis },
      {
        replies: sectionReplies,
      },
    );
    const block = result.saves[0]?.block;
    assert.deepEqual(block?.unrepresented, [byModel, byRole], result.output);
    assert.deepEqual(
      block?.permissions.map((permission) => permission.id),
      ["s2_permission1"],
    );
    assert.ok(result.output.includes("（s2_permission1）"), result.output);
    assert.deepEqual(reportOf(result.lines).slice(-markerLines(byModel, byRole).length), [
      ...markerLines(byModel, byRole),
    ]);
    const reused = await run(
      "check",
      withBlock(state, block ?? { predicates: [], permissions: [] }),
      {
        articles: longArticles,
        analysis,
      },
    );
    assert.deepEqual(reused.sent, []);
    assert.ok(reused.output.includes("（s2_permission1）"), reused.output);
    assert.deepEqual(reportOf(reused.lines).slice(-markerLines(byModel, byRole).length), [
      ...markerLines(byModel, byRole),
    ]);
  });
});

describe("a marked save whose kept permissions break a rule by role", () => {
  it("loads as invalid, as an unmarked one does", () => {
    const state = withBlock(stateOf({ formalization: withRule }), {
      predicates: [receipt],
      permissions: [permitting([lit("Receipt")])],
      unrepresented: [smallFare],
    });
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
