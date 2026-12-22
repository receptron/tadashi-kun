import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { applyRewrite, type ProposedChange } from "../src/core/rewrite.js";
import {
  checkedFormalization,
  rewriteFiles,
  rewriteRefusal,
  unchangedExitCode,
  type RewriteInput,
} from "../src/core/rewritePlan.js";
import {
  buildRewritePrompt,
  changeLines,
  changeTable,
  checkCounts,
  comparisonLines,
  skippedLines,
} from "../src/core/rewriteReport.js";
import { describeAnalysis } from "../src/core/explain.js";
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
      { questionId: "q2", articles: ["第2条", "第3条"], question: "日帰りは", answer: "申請する" },
    ];
    const prompt = buildRewritePrompt(
      [{ label: "第1条", text: "出張は申請する。" }],
      answers,
      conflicting,
      analyze(conflicting),
    );
    assert.match(prompt.user, /第1条 出張は申請する。/);
    assert.match(prompt.user, /\[第1条\] 誰が申請するか → 本人/);
    assert.match(prompt.user, /\[第2条・第3条\] 日帰りは → 申請する/);
    const conflictText = describeAnalysis(conflicting, analyze(conflicting)).join("\n");
    assert.ok(prompt.user.endsWith(conflictText), prompt.user);
    assert.match(prompt.system, /どの条文の決まりを残し/);
    assert.match(
      prompt.system,
      /^- 示された式が二つ以上の矛盾は、示された条文のどれかを直して解きます。どの条文の決まりを残し、どれを変えたかを理由に書いてください。ただし、書いた人の答えから、その前提の場面を意図して禁じていると読み取れるときは直しません。$/m,
    );
    assert.match(
      prompt.system,
      /^- 示された式が一つだけの矛盾（前提の場面がその式だけで起こりえないもの）は、意図して禁じていることがあります。書いた人の答えから、その場面を認める意図が読み取れるときだけ直します。$/m,
    );
    assert.match(
      prompt.system,
      /^- 矛盾に示される式は、矛盾を示すのに足りる組の一つです。示された条文の中の別の決まりも含め、ほかの決まりが単独で、または組み合わさってその前提の場面を禁じているときは、その禁止を崩さないでください。禁止を保てないときは直しません。$/m,
    );
    assert.match(
      prompt.system,
      /^入力は条文の一覧、書いた人が質問に答えた内容、見つかった矛盾です。$/m,
    );
    assert.doesNotMatch(prompt.system, /^- 矛盾は、/m);
    assert.match(prompt.user, /\n見つかった矛盾:\n/);
  });

  it("carries and counts more than one conflict", () => {
    const twice = formalizationOf(
      ["DayTrip", "Abroad", "Apply"],
      [
        rule("rule1", [], "all", [lit("Apply")]),
        rule("rule2", [lit("DayTrip")], "all", [lit("Apply", true)]),
        rule("rule3", [lit("Abroad")], "all", [lit("Apply", true)]),
      ],
      [[lit("DayTrip")], [lit("Abroad")]],
    );
    const analysis = analyze(twice);
    assert.equal(analysis.conflicts.length, 2);
    const prompt = buildRewritePrompt([], [], twice, analysis);
    assert.ok(prompt.user.endsWith(describeAnalysis(twice, analysis).join("\n")), prompt.user);
    assert.match(prompt.user, /矛盾 2:/);
    assert.deepEqual(checkCounts([], twice, analysis), { questions: 0, conflicts: 2 });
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

  it("keeps a reason on one row and shows marks and tags as written", () => {
    const table = changeTable("a_b.txt", "a.書き直し案.txt", [
      {
        article: "第1条",
        before: "*強調* <b>",
        after: "[x](y) & `z`",
        reason: "一行目\n二行目\u2028三",
      },
    ]);
    const rows = table.split("\n").filter((line) => line.startsWith("| 第1条"));
    assert.deepEqual(rows, [
      "| 第1条 | \\*強調\\* &lt;b&gt; | \\[x\\](y) &amp; \\`z\\` | 一行目 二行目 三 |",
    ]);
    assert.match(table, /^# 変更点（a\\_b\.txt/);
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
  const ready: RewriteInput = {
    state: checked({}),
    status: "unchanged",
    sourceProblem: null,
    usesModel: true,
    stateName: "a.tadashi.json",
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
    assert.match(
      rewriteRefusal({ ...ready, status: "unknown" }) ?? "",
      /（a\.tadashi\.json）には.+記録がない.+別の場所に移して.+check/,
    );
    const hidden = rewriteRefusal({ ...ready, status: "unknown", stateName: "a\u202e.json" }) ?? "";
    assert.ok(hidden.includes("a<U+202E>.json"), hidden);
  });

  it("refuses a check stopped while making formulas, and a saved formula with problems", () => {
    const formalizing = { formalization: conflicting, sectionsDone: 1, sectionCount: 2 };
    assert.match(
      rewriteRefusal({ ...ready, state: checked({ formalizing }) }) ?? "",
      /途中で止まって.+check/,
    );
    const broken = { ...conflicting, rules: [rule("rule1", [], "all", [lit("Missing")])] };
    assert.match(
      rewriteRefusal({ ...ready, state: checked({ formalization: broken }) }) ?? "",
      /論理式に問題がある.+formalize を実行し/,
    );
    const unknownAndBroken: RewriteInput = {
      ...ready,
      status: "unknown",
      state: checked({ formalization: broken }),
    };
    assert.match(rewriteRefusal(unknownAndBroken) ?? "", /記録がない/);
    const changedAndBroken: RewriteInput = { ...unknownAndBroken, status: "changed" };
    assert.match(rewriteRefusal(changedAndBroken) ?? "", /変わっている.+check/);
  });
});

describe("rewrite helpers", () => {
  it("names the files beside the document", () => {
    assert.deepEqual(rewriteFiles("dir/規程.docx"), {
      rewrite: "dir/規程.書き直し案.txt",
      changes: "dir/規程.変更点.md",
      rewriteState: "dir/規程.書き直し案.tadashi.json",
    });
  });

  it("trusts only a saved formula without problems", () => {
    assert.equal(checkedFormalization(checked({})), conflicting);
    assert.equal(checkedFormalization(checked({ formalization: null })), null);
    const broken = { ...conflicting, rules: [rule("rule1", [], "all", [lit("Missing")])] };
    assert.equal(checkedFormalization(checked({ formalization: broken })), null);
  });
});

describe("what is shown on the terminal", () => {
  it("shows control characters from the model as codes", () => {
    const hidden = "\u001b[2J\u202e";
    const lines = [
      ...changeLines([{ article: hidden, before: hidden, after: hidden, reason: hidden }]),
      ...skippedLines([{ article: hidden, why: "w" }]),
    ];
    lines.forEach((line) => assert.ok(!line.includes("\u001b") && !line.includes("\u202e"), line));
    assert.match(lines[0], /<U\+001B>\[2J<U\+202E>/);
  });

  it("exits as the checked document would when nothing was changed", () => {
    assert.equal(unchangedExitCode(0, 0), 0);
    assert.equal(unchangedExitCode(0, 1), 1);
    assert.equal(unchangedExitCode(1, 0), 2);
  });
});

describe("buildRewritePrompt, for a conflict of one formula", () => {
  it("carries the advice for a conflict that one formula makes alone", () => {
    const alone = formalizationOf(
      ["DayTrip"],
      [rule("rule1", [], "all", [lit("DayTrip", true)])],
      [[lit("DayTrip")]],
    );
    const analysis = analyze(alone);
    const prompt = buildRewritePrompt([], [], alone, analysis);
    assert.ok(prompt.user.endsWith(describeAnalysis(alone, analysis).join("\n")), prompt.user);
    assert.match(prompt.user, /\n {2}この矛盾は、この式と前提だけで生じます。/);
  });
});

describe("buildRewritePrompt, with nothing to carry", () => {
  it("says so when there are no answers and no conflicts", () => {
    const calm = formalizationOf(["A"], [rule("rule1", [], "all", [lit("A")])]);
    const prompt = buildRewritePrompt([], [], calm, analyze(calm));
    assert.match(prompt.user, /（答えはありません）/);
    assert.match(prompt.user, /（矛盾は見つかっていません）/);
  });
});
