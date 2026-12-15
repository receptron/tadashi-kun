import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { unformalizedArticles } from "../src/core/coverage.js";
import { formalizationOf, rule } from "./helpers.js";

const labelsLeftOut = (text: string, ruleArticles: string[]): string[] => {
  const rules = ruleArticles.map((article) => ({ ...rule("r", [], "all", []), article }));
  return unformalizedArticles(splitArticles(text), formalizationOf([], rules)).map(
    (article) => article.label,
  );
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
