import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { visibleText } from "../src/core/articleList.js";
import { splitArticles } from "../src/core/articles.js";
import { PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import type { Permission } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import { formalizationOf, lit, rule } from "./helpers.js";
import { mayWorkRemotely, notice, run, stateOf, withBlock } from "./permissionsStepFakes.js";

const head = ["", PERMISSIONS_HEADING];
// The report alone: the preview shown before asking comes first.
const reportOf = (lines: string[]): string[] => lines.slice(lines.indexOf(PERMISSIONS_HEADING) - 1);
const read = (count: number): string => `  許可を ${count} 個読み取りました。`;

describe("permissionsStep reports what it read even when it could not save", () => {
  (["changed", "refused", "unready"] as const).forEach((outcome) => {
    it(`for formalize when the save is ${outcome}`, async () => {
      const result = await run("formalize", stateOf(), {}, { saved: outcome });
      assert.deepEqual(reportOf(result.lines), [...head, read(1), `  ${notice(outcome)}`]);
    });
  });

  it("for formalize when the write throws, with the reason", async () => {
    const result = await run("formalize", stateOf(), {}, { saved: new Error("空きがありません") });
    assert.deepEqual(reportOf(result.lines), [
      ...head,
      read(1),
      `  ${notice("saveFailed")}`,
      "    空きがありません",
    ]);
  });

  it("for check when the write throws: the clashes, then why nothing was saved", async () => {
    const result = await run("check", stateOf(), {}, { saved: new Error("空きがありません") });
    const report = result.lines.slice(result.lines.indexOf(PERMISSIONS_HEADING));
    assert.ok(
      report.some((line) => line.includes("permission1")),
      result.output,
    );
    assert.deepEqual(report.slice(-2), [`  ${notice("saveFailed")}`, "    空きがありません"]);
    assert.ok(!result.output.includes(notice("failed")));
    assert.ok(!result.output.includes("保存しました"));
  });

  it("claims the save only when it was saved", async () => {
    const result = await run("formalize", stateOf());
    assert.deepEqual(reportOf(result.lines), [
      ...head,
      "  許可を 1 個読み取り、答えのファイルに保存しました。",
    ]);
  });
});

const broken = withBlock(stateOf(), {
  predicates: [],
  permissions: [{ ...mayWorkRemotely, permits: lit("Nowhere") }],
});
const problem = "    述語 Nowhere がどこにもありません";

describe("permissionsStep keeps the problems of a broken save", () => {
  it("on verify", async () => {
    const result = await run("verify", broken);
    assert.deepEqual(reportOf(result.lines), [
      ...head,
      `  ${notice("invalid")}`,
      `  ${notice("hint")}`,
      problem,
    ]);
  });

  it("when the user says no", async () => {
    const result = await run("check", broken, {}, { agrees: false });
    assert.deepEqual(result.lines.slice(-4), [
      PERMISSIONS_HEADING,
      `  ${notice("invalid")}`,
      `  ${notice("declined")}`,
      problem,
    ]);
  });

  it("when an agent chosen by itself is refused", async () => {
    const gate = { kind: "refuse" as const, message: "止めました" };
    const result = await run("check", broken, {}, { gate });
    assert.deepEqual(reportOf(result.lines), [
      ...head,
      `  ${notice("invalid")}`,
      problem,
      "    止めました",
    ]);
  });

  it("for an old save without a fingerprint, saying how to make one", async () => {
    const old = { ...stateOf({ sourceDigest: undefined }), permissions: { version: "壊れた" } };
    const result = await run("verify", old);
    assert.deepEqual(reportOf(result.lines), [
      ...head,
      `  ${notice("invalid")}`,
      `  ${notice("noDigest")}`,
      "    保存した許可の形が読めません",
    ]);
  });

  it("but not when a new reading failed", async () => {
    const result = await run("check", broken, {}, { replies: [new Error("切れました")] });
    assert.deepEqual(result.lines.slice(-3), [
      PERMISSIONS_HEADING,
      `  ${notice("failed")}`,
      "    切れました",
    ]);
  });
});

describe("permissionsStep on an old save without a fingerprint", () => {
  const old = stateOf({ sourceDigest: undefined });

  it("tells verify to rebuild it", async () => {
    const result = await run("verify", old);
    assert.deepEqual(reportOf(result.lines), [
      ...head,
      `  ${notice("absent")}`,
      `  ${notice("noDigest")}`,
    ]);
  });

  it("keeps the --no-llm reason", async () => {
    const result = await run("check", old, { offline: true });
    assert.deepEqual(reportOf(result.lines), [
      ...head,
      `  ${notice("absent")}`,
      `  ${notice("offline")}`,
      `  ${notice("noDigest")}`,
    ]);
  });
});

describe("permissionsStep exact reports", () => {
  it("when nobody agreed, keeps the earlier notice", async () => {
    const result = await run("check", stateOf(), {}, { agrees: false });
    assert.deepEqual(result.lines.slice(-3), [
      PERMISSIONS_HEADING,
      `  ${notice("absent")}`,
      `  ${notice("declined")}`,
    ]);
  });

  it("when an agent chosen by itself is refused", async () => {
    const gate = { kind: "refuse" as const, message: "止めました" };
    const result = await run("check", stateOf(), {}, { gate });
    assert.deepEqual(reportOf(result.lines), [...head, `  ${notice("absent")}`, "    止めました"]);
  });

  it("when every scene has rules in conflict", async () => {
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
    });
    const result = await run("check", state, { analysis: analyze(torn) });
    assert.deepEqual(reportOf(result.lines), [...head, `  ${notice("allConflicting")}`]);
  });

  it("saves and reports a reading that found nothing as empty, not as a failure", async () => {
    const result = await run(
      "check",
      stateOf(),
      {},
      { replies: [{ predicates: [], permissions: [] }] },
    );
    assert.deepEqual(
      result.saves.map((save) => save.block),
      [{ predicates: [], permissions: [] }],
    );
    assert.deepEqual(result.lines.slice(-2), [PERMISSIONS_HEADING, `  ${notice("empty")}`]);
  });

  it("names a property the reading added by its own description", async () => {
    const childcare = { id: "Childcare", label: "育児中である" };
    const inTraining: Permission = {
      ...mayWorkRemotely,
      when: [lit("Childcare"), lit("Training")],
    };
    const replies = [{ predicates: [childcare], permissions: [inTraining] }];
    const result = await run("check", stateOf(), {}, { replies });
    assert.ok(result.output.includes("育児中である"), result.output);
  });
});

const NEWLINE_SOURCE = "在宅勤務をしてもよい。\n結果: 偽の行";

describe("permissionsStep shows a line break the model wrote as a code", () => {
  const withBreak: Permission = { ...mayWorkRemotely, source: NEWLINE_SOURCE };

  it("in a reading made now, saving it as written", async () => {
    const result = await run(
      "check",
      stateOf(),
      {},
      { replies: [{ predicates: [], permissions: [withBreak] }] },
    );
    assert.equal(result.saves[0]?.block.permissions[0]?.source, NEWLINE_SOURCE);
    assert.ok(!result.lines.includes("結果: 偽の行"));
    assert.ok(result.output.includes(visibleText(NEWLINE_SOURCE)), result.output);
  });

  it("in a saved reading", async () => {
    const state = withBlock(stateOf(), { predicates: [], permissions: [withBreak] });
    const result = await run("verify", state);
    assert.ok(result.lines.every((line) => !line.includes("\n")));
    assert.ok(result.output.includes(visibleText(NEWLINE_SOURCE)), result.output);
  });
});

describe("permissionsStep never throws", () => {
  it("when printing fails, and does not print again", async () => {
    const result = await run("verify", stateOf(), {}, { printFailsAt: 2 });
    assert.equal(result.events.filter((event) => event.startsWith("print:")).length, 2);
  });
});

const outside = { ...mayWorkRemotely, article: "第1条" };
const longText = (body: string): string => body.repeat(150);
const longArticles = splitArticles(
  [
    `第1条 ${longText("研修中は在宅勤務をしてはならない。")}`,
    `第2条 ${longText("在宅勤務をしてもよい。")}`,
  ].join("\n"),
);

describe("permissionsStep stops at the first unusable reply", () => {
  it("and does not send the remaining sections", async () => {
    const wrong = { ...outside, article: "第2条" };
    const replies = [
      { predicates: [], permissions: [wrong] },
      { predicates: [], permissions: [] },
    ];
    const result = await run("check", stateOf(), { articles: longArticles }, { replies });
    assert.equal(result.sent.length, 1);
    assert.equal(result.saves.length, 0);
    assert.deepEqual(result.lines.slice(-2), [
      `  ${notice("failed")}`,
      "    区切り 1 の許可 permission1 は、この区切りにない条文（第2条）を指しています",
    ]);
  });

  it("including one using a property it did not declare", async () => {
    const undeclared = { ...outside, permits: lit("Childcare") };
    const replies = [
      { predicates: [], permissions: [undeclared] },
      { predicates: [], permissions: [] },
    ];
    const result = await run("check", stateOf(), { articles: longArticles }, { replies });
    assert.equal(result.sent.length, 1);
    assert.ok(result.output.includes("宣言していない述語 Childcare"), result.output);
  });
});

describe("permissionsStep on a save with an older kind of fingerprint", () => {
  const legacy = stateOf({ sourceDigest: "articles-cyrb53:1a2b3c" });

  it("tells verify to rebuild it", async () => {
    const result = await run("verify", legacy);
    assert.deepEqual(reportOf(result.lines), [
      ...head,
      `  ${notice("absent")}`,
      `  ${notice("noDigest")}`,
    ]);
  });

  it("keeps the --no-llm reason", async () => {
    const result = await run("check", legacy, { offline: true });
    assert.deepEqual(reportOf(result.lines), [
      ...head,
      `  ${notice("absent")}`,
      `  ${notice("offline")}`,
      `  ${notice("noDigest")}`,
    ]);
  });

  it("sends nothing on check either", async () => {
    const result = await run("check", legacy);
    assert.deepEqual([result.asked, result.sent], [[], []]);
    assert.deepEqual(reportOf(result.lines), [
      ...head,
      `  ${notice("absent")}`,
      `  ${notice("noDigest")}`,
    ]);
  });
});

describe("permissionsStep reuses a usable save without asking", () => {
  it("with --no-llm", async () => {
    const state = withBlock(stateOf(), { predicates: [], permissions: [mayWorkRemotely] });
    const result = await run("check", state, { offline: true });
    assert.deepEqual([result.asked, result.sent, result.saves], [[], [], []]);
    assert.ok(reportOf(result.lines).some((line) => line.includes("permission1")));
    assert.ok(!result.output.includes(notice("offline")));
  });

  it("on verify, even when it holds no permission", async () => {
    const state = withBlock(stateOf(), { predicates: [], permissions: [] });
    const result = await run("verify", state);
    assert.deepEqual([result.asked, result.sent, result.saves], [[], [], []]);
    assert.deepEqual(result.lines, [...head, `  ${notice("empty")}`]);
  });
});

describe("permissionsStep after the preview could not be shown", () => {
  it("neither asks, sends nor prints again", async () => {
    const result = await run("check", stateOf(), {}, { printFailsAt: 2 });
    assert.equal(result.events.filter((event) => event.startsWith("print:")).length, 2);
    assert.deepEqual([result.asked, result.sent], [[], []]);
  });
});
