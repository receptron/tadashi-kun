import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyRewrite, type ProposedChange } from "../src/core/rewrite.js";
import { checkedFormalization, rewriteFiles, rewriteRefusal } from "../src/core/rewritePlan.js";
import { buildRewritePrompt, changeTable, comparisonLines } from "../src/core/rewriteReport.js";
import { analyze } from "../src/core/solve.js";
import { emptyState, type State } from "../src/core/state.js";
import { formalizationOf, lit, rule } from "./helpers.js";

const change = (article: string, after: string, reason = "r"): ProposedChange => ({
  article,
  after,
  reason,
});

const TEXT = [
  "出張規程",
  "",
  "第1条 出張は申請する。",
  "  第2条　日帰りの出張は申請しない。",
  "1. 領収書を出す。",
  "第3条",
].join("\n");

describe("applyRewrite", () => {
  it("replaces only the text after the number, keeping the indent and the empty lines", () => {
    const result = applyRewrite(TEXT, [
      change("第2条", "日帰りの出張も申請する。"),
      change("第3条", "旅費は月末に払う。"),
    ]);
    assert.equal(
      result.text,
      [
        "出張規程",
        "",
        "第1条 出張は申請する。",
        "  第2条　日帰りの出張も申請する。",
        "1. 領収書を出す。",
        "第3条 旅費は月末に払う。",
      ].join("\n"),
    );
    assert.deepEqual(
      result.changes.map((done) => [done.article, done.before, done.after]),
      [
        ["第2条", "日帰りの出張は申請しない。", "日帰りの出張も申請する。"],
        ["第3条", "", "旅費は月末に払う。"],
      ],
    );
    assert.deepEqual(result.skipped, []);
  });

  it("changes a numbered item and a line without a number by their labels", () => {
    const result = applyRewrite(TEXT, [
      change("1.（4行目）", "領収書を一週間以内に出す。"),
      change("1行目", "国内出張規程"),
    ]);
    assert.equal(result.text.split("\n")[4], "1. 領収書を一週間以内に出す。");
    assert.equal(result.text.split("\n")[0], "国内出張規程");
  });

  it("drops a number the model wrote at the head of the new text", () => {
    const result = applyRewrite(TEXT, [change("第1条", "第1条 出張は前日までに申請する。")]);
    assert.equal(result.text.split("\n")[2], "第1条 出張は前日までに申請する。");
  });
});

describe("applyRewrite leaves out what it cannot place", () => {
  it("says why for each change it leaves out", () => {
    const text = ["第1条 A。", "第1条 B。", "第2条 C。"].join("\n");
    const result = applyRewrite(text, [
      change("第9条", "x"),
      change("第1条", "x"),
      change("第2条", "一行目\n二行目"),
      change("第2条", "  "),
      change("第2条", "C。"),
    ]);
    assert.equal(result.text, text);
    assert.deepEqual(
      result.skipped.map((item) => item.why),
      [
        "この番号の条文が見つかりません",
        "この番号の条文が二つ以上あり、どれを直すか決められません",
        "直した文が一行に収まっていません",
        "直した文が空です",
        "もとの文と同じです",
      ],
    );
  });

  it("keeps the first of two changes to one article", () => {
    const result = applyRewrite("第1条 A。", [change("第1条", "B。"), change("第1条", "C。")]);
    assert.equal(result.text, "第1条 B。");
    assert.deepEqual(result.skipped, [{ article: "第1条", why: "同じ条文への直しが二つあります" }]);
  });

  it("reads Windows line ends and returns the text unchanged when nothing is changed", () => {
    assert.equal(
      applyRewrite("第1条 A。\r\n第2条 B。", [change("第2条", "C。")]).text,
      "第1条 A。\n第2条 C。",
    );
    assert.equal(applyRewrite("", []).text, "");
  });
});

const conflicting = formalizationOf(
  ["DayTrip", "Apply"],
  [
    rule("rule1", [], "all", [lit("Apply")]),
    rule("rule2", [lit("DayTrip")], "all", [lit("Apply", true)]),
  ],
  [[lit("DayTrip")]],
);

describe("buildRewritePrompt", () => {
  it("carries the articles, every answer and every conflict", () => {
    const answers = [
      { questionId: "q1", articles: ["第1条"], question: "誰が申請するか", answer: "本人" },
    ];
    const prompt = buildRewritePrompt(
      [{ label: "第1条", text: "出張は申請する。" }],
      answers,
      conflicting,
      analyze(conflicting),
    );
    assert.match(prompt.user, /第1条 出張は申請する。/);
    assert.match(prompt.user, /\[第1条\] 誰が申請するか → 本人/);
    assert.match(prompt.user, /矛盾 1:/);
    assert.match(prompt.system, /どの条文の決まりを残し/);
  });

  it("says so when there are no answers and no conflicts", () => {
    const calm = formalizationOf(["A"], [rule("rule1", [], "all", [lit("A")])]);
    const prompt = buildRewritePrompt([], [], calm, analyze(calm));
    assert.match(prompt.user, /（答えはありません）/);
    assert.match(prompt.user, /（矛盾は見つかっていません）/);
  });
});

describe("the change table and the comparison", () => {
  it("escapes the characters that would break a table cell", () => {
    const table = changeTable("a.txt", "a.書き直し案.txt", [
      { article: "第1条", before: "A|B", after: "C\\D", reason: "r" },
    ]);
    assert.match(table, /^# 変更点（a\.txt → a\.書き直し案\.txt）/);
    assert.ok(table.includes("| 第1条 | A\\|B | C\\\\D | r |"), table);
  });

  it("says when the rewrite could not be compared", () => {
    const counts = { questions: 3, conflicts: 1 };
    assert.deepEqual(comparisonLines(counts, { questions: 0, conflicts: 0 }).slice(2), [
      "  もとの文章: 質問 3 個、矛盾 1 件",
      "  書き直し案: 質問 0 個、矛盾 0 件",
    ]);
    assert.match(comparisonLines(counts, null)[3], /比べられません/);
  });
});

const checked = (overrides: Partial<State>): State => ({
  ...emptyState("a.txt"),
  formalization: conflicting,
  ...overrides,
});

describe("rewriteRefusal", () => {
  const ready = {
    state: checked({}),
    status: "unchanged" as const,
    sourceProblem: null,
    usesModel: true,
  };

  it("lets a finished check of the same text through", () => {
    assert.equal(rewriteRefusal(ready), null);
  });

  it("refuses everything else, saying to run check first where that helps", () => {
    const progress = { questions: [], sectionsRead: 0, sectionCount: 1, byModel: true };
    assert.equal(rewriteRefusal({ ...ready, sourceProblem: "読めない" }), "読めない");
    assert.match(rewriteRefusal({ ...ready, usesModel: false }) ?? "", /--no-llm/);
    assert.match(
      rewriteRefusal({ ...ready, state: checked({ progress }) }) ?? "",
      /途中で止まって.+check/,
    );
    assert.match(
      rewriteRefusal({ ...ready, state: checked({ formalization: null }) }) ?? "",
      /まだ調べていない.+check/,
    );
    assert.match(rewriteRefusal({ ...ready, status: "changed" }) ?? "", /変わっている.+check/);
    assert.match(rewriteRefusal({ ...ready, status: "unknown" }) ?? "", /確かめられません.+check/);
  });
});

describe("rewrite helpers", () => {
  it("names the files beside the document", () => {
    assert.deepEqual(rewriteFiles("dir/規程.docx"), {
      rewrite: "dir/規程.書き直し案.txt",
      changes: "dir/規程.変更点.md",
    });
  });

  it("trusts only a saved formula without problems", () => {
    assert.equal(checkedFormalization(checked({})), conflicting);
    assert.equal(checkedFormalization(checked({ formalization: null })), null);
    const broken = { ...conflicting, rules: [rule("rule1", [], "all", [lit("Missing")])] };
    assert.equal(checkedFormalization(checked({ formalization: broken })), null);
  });
});
