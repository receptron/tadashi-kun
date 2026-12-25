import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { lineDependencies, type Span } from "../src/core/lineDependencies.js";
import { hasUntriedBranch, unreadableReference } from "../src/core/lineMentions.js";

// Lines are written with / between them, so each case reads as one line of text.
const dependenciesOf = (text: string): Span[][] =>
  lineDependencies(splitArticles(text.split("/").join("\n")));
const reaches = (spans: Span[] | undefined, target: number): boolean =>
  (spans ?? []).some((span) => span.from <= target && target <= span.to);

describe("a branch head that may be words after a mention", () => {
  it("reads 第３条の２ 要件 as 第3条の2つの要件 too", () => {
    const dependencies = dependenciesOf(
      "第3条 住所と年齢を要件とする。/第３条の２ 要件を満たす者に限る。/２ 前項による。/第4条 保存する。",
    );
    assert.ok(reaches(dependencies[1], 0));
    assert.ok(reaches(dependencies[2], 0));
  });

  it("does so after a title line too, which may title the words rather than an article", () => {
    const dependencies = dependenciesOf(
      "第3条 住所と年齢を要件とする。/（特例）/第３条の２ 要件のうち一方を満たせば足りる。/２ 前項による。/第4条 保存する。",
    );
    assert.ok(reaches(dependencies[3], 0));
  });

  it("does so when no 第3条 is written, as the line may still carry on the article before", () => {
    const dependencies = dependenciesOf(
      "第2条 申請者は次の基準を満たすものとする。/第３条の２ 要件を満たす者に限る。/２ 前項による。/第4条 第2条を準用する。",
    );
    assert.ok(reaches(dependencies[2], 0));
    assert.ok(reaches(dependencies[3], 2));
  });
});

describe("words the reader has no reading for name every line", () => {
  it("a branch run together with a paragraph longer than the branches tried", () => {
    const dependencies = dependenciesOf(
      "第1条 甲。/第1条の123 乙。/第2条 第1条の百二十三２項を準用する。/第3条 保存する。",
    );
    assert.ok(reaches(dependencies[2], 1));
    // In another section, 第1条 does not run over it.
    const apart = dependenciesOf(
      "第1条 甲。/第2条 第1条の百二十三２項を準用する。/附則/第1条の123 乙。",
    );
    assert.ok(reaches(apart[1], 3));
  });

  it("次 with a number or 各 (次二条, 次各条, 次二項目)", () => {
    ["次二条例外規定", "次各条例外規定", "次二項目"].forEach((words) => {
      const dependencies = dependenciesOf(
        `第1条 甲。/第2条 乙。/第3条 ${words}による。/第4条 丙。`,
      );
      assert.ok(reaches(dependencies[2], 3), words);
    });
  });

  it("a line named by its number (本規程の１行目)", () => {
    const dependencies = dependenciesOf(
      "第1条 甲。/第2条 乙。/第3条 本規程の１行目による。/第4条 申請する。",
    );
    assert.ok(reaches(dependencies[2], 0));
  });
});

describe("a head cut across lines", () => {
  it("counts its number among the numbers written twice", () => {
    const dependencies = dependenciesOf("第1条 甲。/第2条 該当者は除く。/第/2条 対象者を定める。");
    assert.ok(reaches(dependencies[1], 3));
  });
});

describe("branches run together with a paragraph", () => {
  it("are all tried up to the longest branch, and beyond it the words are not read", () => {
    assert.equal(hasUntriedBranch("第1条の1232項"), false);
    assert.equal(hasUntriedBranch("第1条の12342項"), true);
    assert.equal(hasUntriedBranch("第1条の百二十三２項"), true);
    assert.equal(hasUntriedBranch("第1条の百二十号"), false);
    assert.equal(unreadableReference("第1条の百二十三２項を準用する。"), true);
    assert.equal(unreadableReference("第1条の1232項を準用する。"), false);
  });
});
