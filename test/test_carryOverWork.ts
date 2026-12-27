import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver, type CarryOver, type SavedWork } from "../src/core/carryOver.js";
import { noCounts, type CarryCounts } from "../src/core/carrySettle.js";
import { lineMarks } from "../src/core/lineMarks.js";
import type { Rule } from "../src/core/schema.js";
import type { Answer } from "../src/core/state.js";
import { lit } from "./helpers.js";

const LINES = 300;

const asked = (questionId: string, articles: string[], question = "？"): Answer => ({
  questionId,
  articles,
  question,
  answer: "はい",
});

const ruleFrom = (id: string, article: string, source: string): Rule => ({
  id,
  article,
  source,
  when: [],
  then: { kind: "all", literals: [lit(`P${id}`)] },
});

const savedFor = (text: string, answers: Answer[], rules: Rule[] = []): SavedWork => ({
  lines: lineMarks(splitArticles(text)),
  answers,
  formalization: { entity: "社員", predicates: [], rules, assumptions: [], limitations: [] },
});

const carried = (saved: SavedWork, text: string, counts: CarryCounts = noCounts()) =>
  carryOver(saved, splitArticles(text), counts);

const keptIds = (result: CarryOver): string[] =>
  result.ok ? result.carried.answers.map((answer) => answer.questionId) : [result.reason];

const reasonOf = (result: CarryOver): string => (result.ok ? "差分にできた" : result.reason);

describe("carryOver with holes in the saved lists", () => {
  const before = "第1条 一。\n第2条 二。";
  const after = "第1条 一。\n第2条 別。";

  it("skips a missing answer and keeps the one after it", () => {
    const answers: Answer[] = [];
    answers[1] = asked("q2", ["第1条"]);
    assert.deepEqual(keptIds(carried(savedFor(before, answers), after)), ["q2"]);
  });

  it("skips a missing rule and keeps the one after it", () => {
    const rules: Rule[] = [];
    rules[1] = ruleFrom("r2", "第1条", "一。");
    const result = carried(savedFor(before, [], rules), after);
    assert.deepEqual(result.ok ? result.carried.formalization.rules.map((rule) => rule.id) : [], [
      "r2",
    ]);
  });
});

describe("carryOver when one item's drop reaches another", () => {
  it("drops an answer kept at first once a later answer sends back the article it names", () => {
    const before = "第1条 申請する。\n第2条 報告する。\n第3条 精算する。\n第4条 届け出る。";
    const answers = [
      asked("names", ["第3条"], "第1条の場合は？"),
      asked("joint", ["第1条", "第2条"]),
      asked("apart", ["第4条"]),
    ];
    const after = before.replace("報告する", "報告しない");
    assert.deepEqual(keptIds(carried(savedFor(before, answers), after)), ["apart"]);
  });
});

describe("carryOver refusing items it cannot place", () => {
  const before = "第1条 申請する。\n第2条 報告する。";
  const after = before.replace("報告する", "報告しない");

  it("names the first rule whose source is on no line", () => {
    const rules = [
      ruleFrom("r1", "第1条", "どこにもない。"),
      ruleFrom("r2", "第1条", "これもない。"),
    ];
    assert.match(reasonOf(carried(savedFor(before, [], rules), after)), /^規則 r1 の/);
  });

  it("names the first answer about a line that was never there", () => {
    const answers = [asked("a1", ["第98条"]), asked("a2", ["第99条"])];
    assert.match(reasonOf(carried(savedFor(before, answers), after)), /^答え a1 が/);
  });
});

describe("carryOver work", () => {
  const body = Array.from({ length: LINES }, (_, index) => `規定${index}。`);
  const heads = Array.from({ length: LINES }, (_, index) => `第${index + 2}条 定め${index}。`);

  it("checks a chain of joint answers a bounded number of times and spreads each line once", () => {
    const lines = Array.from({ length: LINES }, (_, index) => `第${index + 1}条 規定${index}。`);
    const before = ["前文 目的を書く。", ...lines].join("\n");
    const articles = splitArticles(before);
    const answers = articles
      .slice(2)
      .map((article, index) =>
        asked(`q${index}`, [articles[index + 1]?.label ?? "", article.label]),
      );
    const opening = articles[0];
    const kept = opening === undefined ? [] : [ruleFrom("opening", opening.label, opening.text)];
    const counts = noCounts();
    const result = carried(
      savedFor(before, answers, kept),
      before.replace(`規定${LINES - 1}。`, "終わり。"),
      counts,
    );
    const redo = result.ok ? result.carried.redo.length : -1;
    assert.equal(redo, LINES);
    assert.ok(counts.checks <= 2 * answers.length, `${counts.checks} checks`);
    assert.ok(counts.spreadTaken <= redo, `${counts.spreadTaken} taken`);
  });

  it("marks each line read again once however many answers ask about an untouched article", () => {
    const tail = Array.from({ length: LINES }, (_, index) => `末尾${index}。`);
    const before = ["第1条 目的。", ...heads, `第${LINES + 2}条 最後。`, ...tail].join("\n");
    const after = before.replaceAll("末尾", "改め");
    const answers = heads.map((_, index) => asked(`q${index}`, [`第${index + 2}条`], "第1条は？"));
    const counts = noCounts();
    const result = carried(savedFor(before, answers), after, counts);
    const redo = result.ok ? result.carried.redo.length : -1;
    assert.equal(result.ok ? result.carried.answers.length : -1, LINES);
    assert.ok(counts.counterMarks <= redo, `${counts.counterMarks} marks, ${redo} redo`);
  });

  it("works out a long article's fixed part once however many answers name it", () => {
    const before = ["第1条 目的。", ...body, ...heads, `第${LINES + 2}条 最後。`].join("\n");
    const answers = heads.map((_, index) => asked(`q${index}`, [`第${index + 2}条`], "第1条は？"));
    const counts = noCounts();
    const result = carried(savedFor(before, answers), before.replace("最後。", "終わり。"), counts);
    assert.equal(result.ok ? result.carried.answers.length : -1, LINES);
    assert.equal(counts.spanScans, 1);
  });

  it("hands each reader of an article back a bounded number of times once its lines go", () => {
    const before = ["第1条 目的。", ...body, ...heads, `第${LINES + 2}条 最後。`].join("\n");
    const articles = splitArticles(before);
    const bodyLabels = articles.slice(1, LINES + 1).map((article) => article.label);
    const readers = heads.map((_, index) => asked(`q${index}`, [`第${index + 2}条`], "第1条は？"));
    const answers = [...readers, asked("joint", [...bodyLabels, `第${LINES + 2}条`])];
    const counts = noCounts();
    carried(savedFor(before, answers), before.replace("最後。", "終わり。"), counts);
    const nodes = 2 * Math.ceil(Math.log2(articles.length + 1));
    assert.ok(counts.readerVisits <= LINES * nodes + answers.length, `${counts.readerVisits}`);
    assert.ok(counts.checks <= 2 * answers.length, `${counts.checks} checks`);
  });
});

describe("carryOver on an article named in an answer's words", () => {
  const before = "第1条 目的。\n規定a。\n規定b。\n第2条 別。\n第3条 最後。\n第4条 外。";
  const answers = [asked("names", ["第3条"], "第1条は？"), asked("apart", ["第4条"])];
  const edits: [string, string][] = [
    ["a line of it is removed", before.replace("規定a。\n", "")],
    ["a line is added at its end", before.replace("規定b。\n", "規定b。\n追加。\n")],
    ["a line is added inside it", before.replace("規定a。\n", "規定a。\n追加。\n")],
    ["a line of it changes", before.replace("規定a", "規定x")],
  ];
  edits.forEach(([edit, after]) => {
    it(`asks again when ${edit}`, () => {
      assert.deepEqual(keptIds(carried(savedFor(before, answers), after)), ["apart"]);
    });
  });

  it("keeps the answer when the article is untouched", () => {
    const after = before.replace("外。", "外だ。");
    assert.deepEqual(keptIds(carried(savedFor(before, answers), after)), ["names"]);
  });
});
