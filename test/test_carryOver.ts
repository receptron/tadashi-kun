import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver, type SavedWork } from "../src/core/carryOver.js";
import { isDefinition, lineMarks } from "../src/core/lineMarks.js";
import type { Formalization, Rule } from "../src/core/schema.js";
import type { Answer } from "../src/core/state.js";
import { lit } from "./helpers.js";

const BEFORE = [
  "第1条 社員は出張の前に申請する。",
  "第2条 日帰りの出張には日当を支払わない。",
  "第3条 宿泊を伴う出張には日当を支払う。",
].join("\n");

const ruleFor = (id: string, article: string, source: string, predicate: string): Rule => ({
  id,
  article,
  source,
  when: [lit("Trip")],
  then: { kind: "all", literals: [lit(predicate)] },
});

const savedFormalization = (): Formalization => ({
  entity: "出張",
  predicates: [
    { id: "Trip", label: "出張である" },
    { id: "Apply", label: "申請する" },
    { id: "DayTrip", label: "日帰りである" },
    { id: "Allowance", label: "日当を支払う" },
  ],
  rules: [
    ruleFor("rule1", "第1条", "社員は出張の前に申請する。", "Apply"),
    {
      ...ruleFor("rule2", "第2条", "日帰りの出張には日当を支払わない。", "Allowance"),
      when: [lit("DayTrip")],
      then: { kind: "all", literals: [lit("Allowance", true)] },
    },
    ruleFor("rule3", "第3条", "宿泊を伴う出張には日当を支払う。", "Allowance"),
  ],
  assumptions: [
    { id: "asm1", description: "出張がある", literals: [lit("Trip")] },
    { id: "asm2", description: "日帰りの出張がある", literals: [lit("DayTrip")] },
  ],
  limitations: ["第1条: 申請の期限は式にしない", "全体: 金額は式にしない"],
});

const answer = (id: string, articles: string[]): Answer => ({
  questionId: id,
  articles,
  question: `${id}？`,
  answer: "はい",
});

const saved = (text: string = BEFORE, overrides: Partial<SavedWork> = {}): SavedWork => ({
  lines: lineMarks(splitArticles(text)),
  answers: [answer("q1", ["第1条"]), answer("q2", ["第2条", "第3条"])],
  formalization: savedFormalization(),
  ...overrides,
});

const carriedOrFail = (work: SavedWork, text: string) => {
  const result = carryOver(work, splitArticles(text));
  if (!result.ok) throw new Error(`差分にできませんでした: ${result.reason}`);
  return result.carried;
};

const reasonOf = (work: SavedWork, text: string): string => {
  const result = carryOver(work, splitArticles(text));
  if (result.ok) throw new Error("差分にできてしまいました");
  return result.reason;
};

describe("carryOver", () => {
  it("redoes only the edited line and keeps the rest of the work", () => {
    const edited = BEFORE.replace("事前に", "").replace("出張の前に申請する", "出張の後に届け出る");
    const carried = carriedOrFail(saved(), edited);
    assert.deepEqual(
      carried.redo.map((article) => article.label),
      ["第1条"],
    );
    assert.deepEqual(
      carried.formalization.rules.map((rule) => rule.id),
      ["rule2", "rule3"],
    );
    assert.deepEqual(
      carried.answers.map((kept) => kept.questionId),
      ["q2"],
    );
    assert.deepEqual(carried.removed, ["第1条"]);
  });

  it("drops the predicates only the dropped rules used, and keeps every example situation", () => {
    const edited = BEFORE.replace("社員は出張の前に申請する。", "社員は出張の後に報告する。");
    const carried = carriedOrFail(saved(), edited);
    const predicates = carried.formalization.predicates.map((predicate) => predicate.id);
    assert.deepEqual(predicates, ["Trip", "DayTrip", "Allowance"]);
    assert.deepEqual(
      carried.formalization.assumptions.map((assumption) => assumption.id),
      ["asm1", "asm2"],
    );
  });
});

describe("carryOver: lines that moved or repeat", () => {
  it("follows a line whose number shifted when a line is added before it", () => {
    const text = [
      "はじめに",
      "社員は出張の前に申請する。",
      "日帰りの出張には日当を支払わない。",
    ].join("\n");
    const work = saved(text, {
      answers: [answer("q1", ["2行目"])],
      formalization: {
        ...savedFormalization(),
        rules: [ruleFor("rule1", "2行目", "社員は出張の前に申請する。", "Apply")],
        assumptions: [],
        limitations: ["3行目: 式にしない"],
      },
    });
    const carried = carriedOrFail(work, `目的を定める。\n${text}`);
    assert.deepEqual(
      carried.redo.map((article) => article.label),
      ["1行目"],
    );
    assert.equal(carried.formalization.rules[0]?.article, "3行目");
    assert.deepEqual(carried.answers[0]?.articles, ["3行目"]);
    assert.deepEqual(carried.formalization.limitations, ["4行目: 式にしない"]);
  });

  it("keeps everything else when only a line was removed", () => {
    const shorter = BEFORE.split("\n").slice(1).join("\n");
    const carried = carriedOrFail(saved(), shorter);
    assert.deepEqual(carried.redo, []);
    assert.deepEqual(
      carried.formalization.rules.map((rule) => rule.id),
      ["rule2", "rule3"],
    );
    assert.deepEqual(
      carried.answers.map((kept) => kept.questionId),
      ["q2"],
    );
    assert.deepEqual(carried.removed, ["第1条"]);
  });

  it("reads a line again when an answer it shared lost its other line", () => {
    const shorter = BEFORE.split("\n").slice(0, 2).join("\n");
    const carried = carriedOrFail(saved(), shorter);
    assert.deepEqual(
      carried.redo.map((article) => article.label),
      ["第2条"],
    );
    assert.deepEqual(
      carried.formalization.rules.map((rule) => rule.id),
      ["rule1"],
    );
    assert.deepEqual(
      carried.answers.map((kept) => kept.questionId),
      ["q1"],
    );
  });
});

describe("carryOver: lines a rule may have come from", () => {
  it("redoes an unchanged line too when a rule could have come from it or a changed one", () => {
    // 附則 starts the numbering again, so the second 第1条 is an article, not a mention.
    const text = "第1条 申請する。\n附則\n第1条 届け出る。\n第2条 精算する。";
    const work = saved(text, {
      answers: [],
      formalization: {
        ...savedFormalization(),
        rules: [
          ruleFor("rule1", "第1条", "申請する。", "Apply"),
          ruleFor("rule2", "第2条", "精算する。", "Allowance"),
        ],
        assumptions: [],
        limitations: [],
      },
    });
    const carried = carriedOrFail(work, text.replace("届け出る", "報告する"));
    assert.deepEqual(
      carried.redo.map((article) => article.text),
      // 附則 has no 。, so it is read with the line after it.
      ["申請する。", "附則", "報告する。"],
    );
    assert.deepEqual(
      carried.formalization.rules.map((rule) => rule.id),
      ["rule2"],
    );
  });

  it("treats two lines with the same text as changed, since they cannot be told apart", () => {
    const text = "前文。\n申請する。\n申請する。\n第3条 精算する。";
    const work = saved(text, {
      answers: [answer("q1", ["第3条"])],
      formalization: {
        ...savedFormalization(),
        rules: [ruleFor("rule3", "第3条", "精算する。", "Apply")],
        assumptions: [],
        limitations: [],
      },
    });
    const carried = carriedOrFail(work, `${text}\n第4条 返す。`);
    assert.deepEqual(
      carried.redo.map((article) => article.label),
      ["2行目", "3行目", "第4条"],
    );
    assert.deepEqual(
      carried.formalization.rules.map((rule) => rule.id),
      ["rule3"],
    );
  });
});

describe("carryOver: reading the whole document again", () => {
  it("reads the whole document again when a definition line changed", () => {
    const text = `「出張」とは、会社の外で働くことをいう。\n${BEFORE}`;
    const edited = text.replace("会社の外", "遠く");
    assert.match(reasonOf(saved(text), edited), /言葉を定めたり範囲を決めたりする文/);
  });

  it("reads the whole document again when a definition line is added or removed", () => {
    const definition = "「日当」とは、出張の手当をいう。";
    assert.match(
      reasonOf(saved(), `${definition}\n${BEFORE}`),
      /言葉を定めたり範囲を決めたりする文/,
    );
    assert.match(
      reasonOf(saved(`${definition}\n${BEFORE}`), BEFORE),
      /言葉を定めたり範囲を決めたりする文/,
    );
  });

  it("reads the whole document again when no line text changed", () => {
    assert.match(reasonOf(saved(), BEFORE), /並び方だけ/);
  });

  it("reads the whole document again for a save made before line marks existed", () => {
    assert.match(reasonOf(saved(BEFORE, { lines: undefined }), BEFORE), /前の版/);
  });

  it("reads the whole document again when there is no formalization yet", () => {
    assert.match(reasonOf(saved(BEFORE, { formalization: null }), BEFORE), /論理式がまだない/);
  });

  it("reads the whole document again for a rule that names no line", () => {
    const work = saved(BEFORE, {
      formalization: {
        ...savedFormalization(),
        rules: [ruleFor("ruleX", "第9条", "どこにもない文。", "Apply")],
      },
    });
    assert.match(reasonOf(work, BEFORE.replace("申請", "報告")), /ruleX/);
  });
});

describe("carryOver: answers and the saved work", () => {
  it("drops an answer about a line that is gone", () => {
    const carried = carriedOrFail(saved(), BEFORE.split("\n").slice(1).join("\n"));
    assert.deepEqual(
      carried.answers.map((kept) => kept.questionId),
      ["q2"],
    );
  });

  it("does not change the saved work it was given", () => {
    const work = saved();
    const copy = structuredClone(work);
    carriedOrFail(work, BEFORE.replace("申請", "報告"));
    assert.deepEqual(work, copy);
  });
});

describe("isDefinition", () => {
  it("finds lines that define a word", () => {
    assert.equal(isDefinition("「会員」とは、本サービスを利用する者をいう。"), true);
    assert.equal(isDefinition("「商品」とはテイクアウト商品の総称をいう。"), true);
    assert.equal(isDefinition("この規約で使う言葉の意味は次のとおりとし、手当をいう。"), true);
  });

  it("leaves other lines alone", () => {
    assert.equal(isDefinition("社員は出張の前に申請する。"), false);
    assert.equal(isDefinition("「受付済み」が表示される。"), false);
    assert.equal(isDefinition(""), false);
  });
});
