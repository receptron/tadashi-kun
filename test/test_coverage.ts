import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import {
  describeUnformalized,
  UNFORMALIZED_HEADING,
  unformalizedArticles,
} from "../src/core/coverage.js";
import { formalizationOf, rule } from "./helpers.js";

// Each rule names a label and copies that line's text, as the prompt asks.
const labelsLeftOut = (text: string, ruleArticles: string[]): string[] => {
  const articles = splitArticles(text);
  const rules = ruleArticles.map((article) => ({
    ...rule("r", [], "all", []),
    article,
    source: articles.find((line) => line.label === article.trim())?.text ?? "",
  }));
  return unformalizedArticles(articles, formalizationOf([], rules)).map((line) => line.label);
};

describe("unformalizedArticles", () => {
  it("lists the articles no rule names, in order", () => {
    const text = "出張規程\n第1条 申請する。\n第2条 承認する。\n1. 届け出る。";
    assert.deepEqual(labelsLeftOut(text, ["第1条"]), ["1行目", "第2条", "1.（4行目）"]);
    assert.deepEqual(labelsLeftOut(text, ["1行目", "第1条", "第2条", "1.（4行目）"]), []);
  });

  it("counts an article named by several rules once, and ignores spaces around the name", () => {
    assert.deepEqual(labelsLeftOut("第1条 A。\n第2条 B。", [" 第1条 ", "第1条", "第2条"]), []);
    assert.deepEqual(labelsLeftOut("第1条 A。", [" 第1条 "]), []);
  });

  it("tells two lines with the same number apart by the rule's source", () => {
    const text = "第1条 申請する。\n第1条 申請しない。";
    const rules = [{ ...rule("r", [], "all", []), article: "第1条", source: "申請する。" }];
    const left = unformalizedArticles(splitArticles(text), formalizationOf([], rules));
    assert.deepEqual(left, [{ label: "第1条", text: "申請しない。" }]);
  });

  it("needs the whole text, not a part of it, to tell shared numbers apart", () => {
    const text = "第1条 社員は申請する。\n第1条 申請する。";
    const only = (source: string) => [{ ...rule("r", [], "all", []), article: "第1条", source }];
    const left = (source: string) =>
      unformalizedArticles(splitArticles(text), formalizationOf([], only(source))).map(
        (a) => a.text,
      );
    assert.deepEqual(left("社員は申請する。"), ["申請する。"]);
    assert.deepEqual(left("第1条 申請する。"), ["社員は申請する。"]);
    assert.deepEqual(left(""), ["社員は申請する。", "申請する。"]);
  });

  it("lists both lines when a source could quote either of two lines with the same number", () => {
    const text = "第1条 第1条申請書を提出する。\n第1条 申請書を提出する。";
    const only = (source: string) => [{ ...rule("r", [], "all", []), article: "第1条", source }];
    const left = (source: string) =>
      unformalizedArticles(splitArticles(text), formalizationOf([], only(source))).map(
        (a) => a.text,
      );
    assert.deepEqual(left("第1条申請書を提出する。"), [
      "第1条申請書を提出する。",
      "申請書を提出する。",
    ]);
    assert.deepEqual(left("申請書を提出する。"), ["第1条申請書を提出する。"]);
  });

  it("does not count a near name or a rule for an article that is not there", () => {
    assert.deepEqual(labelsLeftOut("第1条 A。", ["第１条", "第9条"]), ["第1条"]);
    assert.deepEqual(labelsLeftOut("", ["第1条"]), []);
  });
});

describe("unformalizedArticles with a source that quotes another line", () => {
  it("does not credit a line whose number a rule names when its source quotes another line", () => {
    const text = "第１条 申請する。\n第1条 通知する。";
    const only = [{ ...rule("r", [], "all", []), article: "第1条", source: "申請する。" }];
    const left = unformalizedArticles(splitArticles(text), formalizationOf([], only));
    assert.deepEqual(
      left.map((a) => a.text),
      ["申請する。", "通知する。"],
    );
    ["第１条\u3000申請する。", "第１条 申請する。", "第１条申請する。"].forEach((source) => {
      const copied = [{ ...rule("r", [], "all", []), article: "第1条", source }];
      const listed = unformalizedArticles(splitArticles(text), formalizationOf([], copied));
      assert.deepEqual(listed.length, 2, source);
    });
    const right = [{ ...rule("r", [], "all", []), article: "第1条", source: "通知する。" }];
    const covered = unformalizedArticles(splitArticles(text), formalizationOf([], right));
    assert.deepEqual(
      covered.map((a) => a.text),
      ["申請する。"],
    );
  });
});

describe("unformalizedArticles needs the copied text of the line", () => {
  it("lists a line whose rule paraphrases it or copies only part of it", () => {
    const text = "第1条 社員は出張の前に申請する。";
    ["社員は申請する。", "出張の前に申請する"].forEach((source) => {
      const rules = [{ ...rule("r", [], "all", []), article: "第1条", source }];
      const left = unformalizedArticles(splitArticles(text), formalizationOf([], rules));
      assert.equal(left.length, 1, source);
    });
  });

  it("does not credit a line when the source copies another line with a number in front", () => {
    const cases: [string, string, string][] = [
      ["1. 申請する。\n1. 通知する。", "1.（2行目）", "1. 申請する。"],
      ["第 １ 条 申請する。\n第1条 通知する。", "第1条", "第 １ 条 申請する。"],
      ["第１条 申請する。\n第1条 通知する。", "第1条", "第1条 申請する。"],
    ];
    cases.forEach(([text, article, source]) => {
      const rules = [{ ...rule("r", [], "all", []), article, source }];
      const left = unformalizedArticles(splitArticles(text), formalizationOf([], rules));
      assert.ok(
        left.some((line) => line.text === "通知する。"),
        `${text} / ${source}`,
      );
    });
  });
});

describe("unformalizedArticles with a number that is not the rule's own", () => {
  it("keeps both lines listed when a source's number belongs to another line", () => {
    const cases: [string, string, string][] = [
      [
        "第1条 申請書を提出する。\n第2条 第3条申請書を提出する。",
        "第1条",
        "第3条申請書を提出する。",
      ],
      ["第1条 申請する。\n第2条 ① 申請する。", "第1条", "① 申請する。"],
      ["第1条 申請する。\n第2条 申請する。", "第1条", "第2条 申請する。"],
      ["第1条 第2条違反を報告する。\n第2条違反を報告する。", "第1条", "第2条違反を報告する。"],
      ["第1条 申請する。\n第2条 第1条 申請する。", "第1条", "第1条 申請する。"],
      ["第1条 2行目 署名する。\n署名する。", "第1条", "2行目 署名する。"],
      ["第1条 1.（2行目） 署名する。\n1. 署名する。", "第1条", "1.（2行目） 署名する。"],
      ["第1条 2行目 署名する。\n署名する。", "2行目", "2行目 署名する。"],
      ["第1条 1.（2行目） 署名する。\n1. 署名する。", "1.（2行目）", "1.（2行目） 署名する。"],
    ];
    cases.forEach(([text, article, source]) => {
      const rules = [{ ...rule("r", [], "all", []), article, source }];
      const left = unformalizedArticles(splitArticles(text), formalizationOf([], rules));
      assert.equal(left.length, 2, source);
    });
  });

  it("accepts the rule's own number in front, for articles and items", () => {
    const cases: [string, string, string][] = [
      ["第1条 申請する。\n第2条 承認する。", "第1条", "第1条 申請する。"],
      ["1. 申請する。\n2. 承認する。", "1.（1行目）", "1. 申請する。"],
      ["1. 申請する。\n1. 承認する。", "1.（2行目）", "1. 承認する。"],
      ["第1条 申請する。\n署名する。", "2行目", "2行目 署名する。"],
      ["1. 申請する。\n1. 署名する。", "1.（2行目）", "1.（2行目） 署名する。"],
    ];
    cases.forEach(([text, article, source]) => {
      const rules = [{ ...rule("r", [], "all", []), article, source }];
      const left = unformalizedArticles(splitArticles(text), formalizationOf([], rules));
      assert.equal(left.length, 1, source);
    });
  });

  it("confirms every one of many lines that share one number", () => {
    const lines = Array.from({ length: 2000 }, (__, index) => `第1条 決まり${index}。`);
    const articles = splitArticles(lines.join("\n"));
    const rules = articles.map((line) => ({
      ...rule("r", [], "all", []),
      article: "第1条",
      source: line.text,
    }));
    assert.deepEqual(unformalizedArticles(articles, formalizationOf([], rules)), []);
  });
});

describe("unformalizedArticles with identical lines", () => {
  it("keeps both listed when two lines share a number and a text", () => {
    const text = "第1条 申請する。\n第1条 申請する。";
    const rules = [{ ...rule("r", [], "all", []), article: "第1条", source: "申請する。" }];
    const left = unformalizedArticles(splitArticles(text), formalizationOf([], rules));
    assert.equal(left.length, 2);
  });

  it("tells two identical numbered items apart only by the line the rule names", () => {
    const articles = splitArticles("1. 申請する。\n1. 申請する。");
    const leftFor = (source: string): string[] =>
      unformalizedArticles(
        articles,
        formalizationOf([], [{ ...rule("r", [], "all", []), article: "1.（1行目）", source }]),
      ).map((article) => article.label);
    assert.deepEqual(leftFor("申請する。"), ["1.（2行目）"]);
    assert.deepEqual(leftFor("1. 申請する。"), ["1.（1行目）", "1.（2行目）"]);
  });
});

describe("describeUnformalized", () => {
  it("heads the lines no rule copied, in order, with their labels", () => {
    const articles = splitArticles("出張規程\n第1条 申請する。\n第2条 承認する。");
    const copied = { ...rule("r1", [], "all", []), article: "第1条", source: "申請する。" };
    assert.deepEqual(describeUnformalized(articles, formalizationOf([], [copied])), [
      "",
      UNFORMALIZED_HEADING,
      "  - 1行目 出張規程",
      "  - 第2条 承認する。",
    ]);
  });

  it("says nothing when every line was copied, or when no lines are given", () => {
    const articles = splitArticles("第1条 申請する。");
    const copied = { ...rule("r1", [], "all", []), article: "第1条", source: "申請する。" };
    assert.deepEqual(describeUnformalized(articles, formalizationOf([], [copied])), []);
    assert.deepEqual(describeUnformalized([], formalizationOf([], [])), []);
  });
});
