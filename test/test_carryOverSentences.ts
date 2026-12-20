import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles, type Article } from "../src/core/articles.js";
import { carryOver, type SavedWork } from "../src/core/carryOver.js";
import { unformalizedArticles } from "../src/core/coverage.js";
import { lineMarks } from "../src/core/lineMarks.js";
import type { Formalization, Rule } from "../src/core/schema.js";
import { lit } from "./helpers.js";

const ruleOf = (article: Article, index: number): Rule => ({
  id: `rule${index + 1}`,
  article: article.label,
  source: `${article.label} ${article.text}`,
  when: [],
  then: { kind: "all", literals: [lit(`P${index + 1}`)] },
});

// One rule per line, its source written with the line's number, and no answers.
const savedFor = (text: string): SavedWork => {
  const articles = splitArticles(text);
  const formalization: Formalization = {
    entity: "社員",
    predicates: articles.map((_, index) => ({ id: `P${index + 1}`, label: `性質${index + 1}` })),
    rules: articles.map(ruleOf),
    assumptions: [],
    limitations: [],
  };
  return { lines: lineMarks(articles), answers: [], formalization };
};

const redoOf = (before: string, after: string): string[] | null => {
  const result = carryOver(savedFor(before), splitArticles(after));
  return result.ok ? result.carried.redo.map((article) => article.label) : null;
};

describe("carryOver: where a sentence ends", () => {
  it("does not end a sentence at a full stop inside brackets", () => {
    const before = "第1条 社員（研修中の者を除く。）\nに支給する。\n第3条 役員には支給しない。";
    assert.deepEqual(redoOf(before, before.replace("社員", "役員")), ["第1条", "2行目"]);
    assert.deepEqual(redoOf(before, before.replace("に支給する。", "に貸与する。")), [
      "第1条",
      "2行目",
    ]);
  });

  it("does not end a sentence at a full stop while a bracket is still open", () => {
    const before = "第1条 社員（研修中の者を除く。\n役員を含む。）\nに支給する。\n第3条 届け出る。";
    assert.deepEqual(redoOf(before, before.replace("に支給する。", "に貸与する。")), [
      "第1条",
      "2行目",
      "3行目",
    ]);
  });

  it("reads everything again when a definition runs past a bracketed full stop", () => {
    const before =
      "第1条 「受給者」とは、社員（研修中の者を除く。）\n及び顧問とする。\n第2条 届け出る。";
    assert.equal(redoOf(before, before.replace("顧問", "役員")), null);
    assert.equal(redoOf(before, before.replace("\n及び顧問とする。", "")), null);
  });

  it("finds a defining word split over the line break", () => {
    const before =
      "第1条 「受給者」と\nは、社員とする。\n第2条 受給者に支給する。\n第3条 届け出る。";
    assert.equal(redoOf(before, before.replace("社員", "役員")), null);
    const plain = "第1条 社員に支給する。\n第2条 受給者に支給する。\n第3条 届け出る。";
    assert.equal(redoOf(plain, before), null);
    assert.equal(redoOf(before, plain), null);
  });
});

const withRule = (text: string, rule: Pick<Rule, "article" | "source">): SavedWork => {
  const work = savedFor(text);
  const formalization = work.formalization ?? assert.fail();
  const rules = [{ ...(formalization.rules[0] ?? assert.fail()), ...rule }];
  return {
    ...work,
    formalization: { ...formalization, rules: [...rules, ...formalization.rules.slice(-1)] },
  };
};

const keptSources = (work: SavedWork, after: string): string[] => {
  const result = carryOver(work, splitArticles(after));
  assert.ok(result.ok, result.ok ? "" : result.reason);
  return result.carried.formalization.rules.map((rule) => rule.source);
};

describe("carryOver: item marks and brackets", () => {
  it("reads a line again when only its item mark changed", () => {
    const before = "第1条 区分\n①の者に支給する。\n第2条 区分②の者に支給しない。\n第3条 届け出る。";
    const after = "第1条 区分\n②の者に支給する。\n第2条 区分②の者に支給しない。";
    assert.deepEqual(redoOf(before, after), ["第1条", "②（2行目）"]);
  });

  it("treats a change to an item mark alone as a changed line, not a reordering", () => {
    const before = "第1条 区分\n①の者に支給する。\n第2条 届け出る。";
    assert.deepEqual(redoOf(before, before.replace("①", "②")), ["第1条", "②（2行目）"]);
  });

  it("reads everything again when an item mark changes inside a definition", () => {
    const before =
      "第1条 「受給者」とは、区分\n①の社員をいう。\n第2条 届け出る。\n第3条 申請する。";
    const after = before.replace("①", "②").replace("申請する。", "報告する。");
    assert.equal(redoOf(before, after), null);
  });

  it("ignores a closing list mark that has nothing open", () => {
    const before = "第1条 1）社員（研修中の者を除く。\n）に支給する。\n第2条 顧問に支給しない。";
    assert.deepEqual(redoOf(before, before.replace("社員", "顧問")), ["第1条", "2行目"]);
    const defining =
      "第1条 1）「受給者」とは、社員（研修中の者を除く。\n役員を含む。）を対象とする。\n第2条 届け出る。";
    assert.equal(redoOf(defining, defining.replace("役員", "顧問")), null);
  });
});

describe("carryOver: renumbered sources", () => {
  it("renumbers each part of a source on its own", () => {
    const before = "第1条 社員\nに支給する。\n第2条 届け出る。";
    const work = withRule(before, { article: "第1条", source: "第1条 社員\n2行目 に支給する。" });
    assert.deepEqual(keptSources(work, `前文。\n${before}`), [
      "第1条 社員\n3行目 に支給する。",
      "第2条 届け出る。",
    ]);
  });

  it("keeps a source part that is a line's exact text", () => {
    const before = "第1条 1. 社員に支給する。\n第2条 届け出る。\n第3条 申請する。";
    const work = withRule(before, { article: "第1条", source: "1. 社員に支給する。" });
    const after = "第1条 目的を書く。\n第2条 1. 社員に支給する。\n第3条 申請する。";
    assert.deepEqual(keptSources(work, after), ["1. 社員に支給する。", "第3条 申請する。"]);
  });

  it("writes a kept rule's source with its line's current number, so coverage still finds it", () => {
    const before = "第1条 支給する。\n第2条 届け出る。";
    const after = "第1条 目的を書く。\n第2条 支給する。\n第3条 届け出る。";
    const result = carryOver(savedFor(before), splitArticles(after));
    assert.ok(result.ok);
    assert.deepEqual(
      result.carried.formalization.rules.map((rule) => [rule.article, rule.source]),
      [
        ["第2条", "第2条 支給する。"],
        ["第3条", "第3条 届け出る。"],
      ],
    );
    const missing = unformalizedArticles(splitArticles(after), result.carried.formalization);
    assert.deepEqual(
      missing.map((article) => article.label),
      ["第1条"],
    );
  });
});
