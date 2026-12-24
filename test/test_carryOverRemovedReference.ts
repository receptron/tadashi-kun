import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver, type Carried, type SavedWork } from "../src/core/carryOver.js";
import { savedFor } from "./savedWork.js";

const carriedOrFail = (work: SavedWork, text: string): Carried => {
  const result = carryOver(work, splitArticles(text));
  if (!result.ok) throw new Error(`差分にできませんでした: ${result.reason}`);
  return result.carried;
};

const redoLabels = (carried: Carried): string[] => carried.redo.map((article) => article.label);

// Articles no edit here touches, so a recheck stays partial rather than rereading the whole text.
const UNRELATED = "\n第7条 報告する。\n第8条 保存する。\n第9条 廃止する。\n第10条 附則を定める。";

const EXCEPTION =
  "第1条 出張には旅費を支給する。\n第2条 前条の規定にかかわらず、私用を兼ねる出張の旅費は、支給しない。\n第3条 精算する。";

const TWO_REFERENCES =
  "第1条 出張者には旅費を支給する。\n第2条 宿泊者には宿泊費を支給する。\n支給方法を定める。\n前条の規定にかかわらず、第1条の対象者には支給しない。\n第4条 精算する。";

const UNDER_A_HEADING =
  "第1条 出張には旅費を支給する。\n第2条 私用を兼ねる出張について定める。\n前条の規定にかかわらず、私用を兼ねる出張には支給しない。\n第3条 精算する。";

const withoutLeaning = (work: SavedWork): SavedWork => ({
  ...work,
  lines: work.lines?.map(({ label, digest }) => ({ label, digest })),
});

describe("carryOver: a line that no longer points where it did", () => {
  it("reads the article again when the words pointing at it were taken out", () => {
    const after = EXCEPTION.replace("前条の規定にかかわらず、", "");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(EXCEPTION), after)), ["第1条", "第2条"]);
  });

  it("reads the article again when the line pointing at it was removed", () => {
    const before = "第1条 申請する。\n第2条 第1条の場合は精算しない。\n第3条 報告する。";
    const after = "第1条 申請する。\n第3条 報告する。";
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第1条"]);
  });

  it("reads the line before again when a ただし line after it was removed", () => {
    const before = "第1条 申請する。\n国内は届け出る。\nただし近場を除く。\n第2条 精算する。";
    const after = "第1条 申請する。\n国内は届け出る。\n第2条 精算する。";
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["2行目"]);
  });

  it("reads a kept line and what it pointed at again when a heading above it was removed", () => {
    const before = UNDER_A_HEADING;
    const after = before.replace("\n第2条 私用を兼ねる出張について定める。", "");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第1条", "2行目"]);
  });

  it("reads a kept line again when a heading added above gives its 前条 something to name", () => {
    const before = "第1条 申請する。\n精算する。\n前条の対象には支給する。\n第3条 報告する。";
    const after = before.replace("\n精算する。", "\n第2条 精算する。");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), [
      "第1条",
      "第2条",
      "3行目",
    ]);
  });

  it("reads a kept line again when 前条 stops naming a line and 次条 starts naming it", () => {
    const before = `第2条 旅費を支給する。\n第3条 支給方法を定める。\n前条の場合は支給せず、次条の場合は支給する。\n第5条 精算する。${UNRELATED}`;
    const after = before.replace("第3条 支給方法", "第1条 支給方法");
    assert.ok(redoLabels(carriedOrFail(savedFor(before), after)).includes("3行目"));
  });

  it("reads a kept line again when the article it named was removed", () => {
    const before = "第1条 申請する。\n第2条 精算する。\n第3条 第2条の場合は報告する。";
    const after = "第1条 申請する。\n第3条 第2条の場合は報告する。";
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第3条"]);
  });

  it("reads a kept line again when one reference moved and another still covers the old line", () => {
    const before = TWO_REFERENCES;
    const after = before.replace("\n支給方法を定める。", "\n第3条 支給方法を定める。");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), [
      "第1条",
      "第2条",
      "第3条",
      "4行目",
    ]);
  });

  it("leaves the article alone when the line pointing at it is kept", () => {
    const after = EXCEPTION.replace("精算する", "清算する");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(EXCEPTION), after)), ["第3条"]);
  });
});

describe("carryOver: what a save recorded about where its lines pointed", () => {
  it("still carries over a save that does not record what its lines pointed at", () => {
    const after = EXCEPTION.replace("前条の規定にかかわらず、", "");
    assert.deepEqual(redoLabels(carriedOrFail(withoutLeaning(savedFor(EXCEPTION)), after)), [
      "第2条",
    ]);
  });

  it("ignores a recorded line that is not in the save", () => {
    const work = savedFor(EXCEPTION);
    const outOfRange = [[{ from: 7, to: Number.MAX_SAFE_INTEGER }]];
    const lines = work.lines?.map((mark) =>
      mark.label === "第2条" ? { ...mark, leansOn: outOfRange } : mark,
    );
    const after = EXCEPTION.replace("前条の規定にかかわらず、", "");
    assert.deepEqual(redoLabels(carriedOrFail({ ...work, lines }, after)), ["第2条"]);
  });

  it("reads kept lines again when what they recorded no longer matches the text", () => {
    const work = savedFor(EXCEPTION);
    const lines = work.lines?.map((mark) => ({ ...mark, leansOn: [[{ from: 2, to: 2 }]] }));
    const after = EXCEPTION.replace("前条の規定にかかわらず、", "");
    assert.equal(carryOver({ ...work, lines }, splitArticles(after)).ok, false);
  });
});

const BRANCH =
  "第1条 出張には旅費を支給する。\n第1条の2 宿泊には宿泊費を支給する。\n第2条 第1条の規定にかかわらず、私用の出張には支給しない。\n第3条 精算する。";

const ITEM =
  "第1条 出張には旅費を支給する。\n第2条 支給の例外を定める。\n① 第1条の規定にかかわらず、私用の出張には支給しない。\n第3条 精算する。";

describe("carryOver: references to branch articles and from numbered items", () => {
  it("reads 第1条 again, not 第1条の2, when 第2条 stops naming it", () => {
    const after = BRANCH.replace("第1条の規定にかかわらず、", "");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(BRANCH), after)), ["第1条", "第2条"]);
  });

  it("reads 第2条 again when only the 第1条 it names changed", () => {
    const after = BRANCH.replace("出張には旅費を", "出張には日当を");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(BRANCH), after)), ["第1条", "第2条"]);
  });

  it("reads 第1条 again when an item that named it is deleted", () => {
    const after = ITEM.replace("\n① 第1条の規定にかかわらず、私用の出張には支給しない。", "");
    assert.ok(redoLabels(carriedOrFail(savedFor(ITEM), after)).includes("第1条"));
  });

  it("reads the item again when only the 第1条 it names changed", () => {
    const after = ITEM.replace("出張には旅費を", "出張には日当を");
    assert.ok(redoLabels(carriedOrFail(savedFor(ITEM), after)).includes("①（3行目）"));
  });
});

const OWN_ITEM =
  "第1条 出張には旅費を支給する。\n① 第1条第1項の規定にかかわらず、私用の出張には支給しない。\n第2条 精算する。\n第3条 報告する。";

const DURATION =
  "第1条 申請は3日以内に行う。\n第1条の3 海外出張には事前承認を要する。\n第2条 第1条の3日以内の期限は、災害時には適用しない。\n第3条 精算する。";

describe("carryOver: mentions that are easy to misread", () => {
  it("reads an item again when its own article's first line changed", () => {
    const after = OWN_ITEM.replace("旅費", "日当");
    assert.ok(redoLabels(carriedOrFail(savedFor(OWN_ITEM), after)).includes("①（2行目）"));
  });

  it("reads 第1条 again when an item naming its own article is deleted", () => {
    const after = OWN_ITEM.replace(
      "\n① 第1条第1項の規定にかかわらず、私用の出張には支給しない。",
      "",
    );
    assert.ok(redoLabels(carriedOrFail(savedFor(OWN_ITEM), after)).includes("第1条"));
  });

  it("reads 第2条 again when the deadline in 第1条 it names changed", () => {
    const after = DURATION.replace("3日以内に行う", "5日以内に行う");
    assert.ok(redoLabels(carriedOrFail(savedFor(DURATION), after)).includes("第2条"));
  });
});

const NO_BASE = `${"第1条 出張には旅費を支給する。\n第2条の2 前条の規定にかかわらず、私用には支給しない。\n第3条 精算する。"}${UNRELATED}`;

const TWICE = `${"第1条 出張には旅費を支給する。\n国内出張には日当を支給する。\n第2条 前条の日当は、私用の場合には支給しない。\n第3条 精算する。\n第1条 この規程は公布の日から施行する。"}${UNRELATED}`;

const WRAPPED = `${"第1条 申請は3日以内に行う。\n第2条 災害時には、\n第1条の3日以内の期限を適用しない。\n第3条 精算する。"}${UNRELATED}`;

describe("carryOver: articles missing, repeated or wrapped", () => {
  it("reads 第2条の2 again when 第1条, its 前条 with no 第2条, changed", () => {
    const after = NO_BASE.replace("旅費", "日当");
    assert.ok(redoLabels(carriedOrFail(savedFor(NO_BASE), after)).includes("第2条の2"));
  });

  it("reads 第2条 again when a body line of the first of two 第1条 changed", () => {
    const after = TWICE.replace("国内出張には日当", "国内出張には宿泊費");
    assert.ok(redoLabels(carriedOrFail(savedFor(TWICE), after)).includes("第2条"));
  });

  it("reads a wrapped 「第1条の3日以内」 again when 第1条 changed", () => {
    const after = WRAPPED.replace("3日以内に行う", "5日以内に行う");
    assert.ok(redoLabels(carriedOrFail(savedFor(WRAPPED), after)).includes("第1条の3"));
  });

  it("reads 第1条 again when the wrapped line naming it is removed", () => {
    const after = WRAPPED.replace("\n第1条の3日以内の期限を適用しない。", "");
    assert.ok(redoLabels(carriedOrFail(savedFor(WRAPPED), after)).includes("第1条"));
  });
});

const WRAPPED_KANJI = `${"第1条 出張には旅費を支給する。\n国内出張には日当を支給する。\n第2条 私用を兼ねる出張には、\n第一条の規定を適用しない。\n第3条 精算する。"}${UNRELATED}`;

const WRAPPED_BRANCH = `${"第1条 申請は3日以内に行う。\n第1条の2 海外出張には承認を要する。\n海外出張には宿泊費を支給する。\n第2条 前条の規定にかかわらず、私用には支給しない。\n第3条 災害時には、\n第1条の3日以内の期限を適用しない。\n第4条 報告する。"}${UNRELATED}`;

const SUPPLEMENT =
  "第1条 旅費を支給する。\n第2条 前条に従う。\n第3条 申請する。\n第4条 精算する。\n第5条 報告する。\n第6条 保存する。\n附則\n第1条 この規程は公布の日から施行する。";

describe("carryOver: wrapped headings and supplementary numbering", () => {
  it("reads a wrapped 「第一条の規定」 again when a body line of 第1条 changed", () => {
    const after = WRAPPED_KANJI.replace("国内出張には日当", "国内出張には宿泊費");
    assert.ok(redoLabels(carriedOrFail(savedFor(WRAPPED_KANJI), after)).includes("第2条"));
  });

  it("reads the body of 第1条 again when the wrapped sentence naming it is removed", () => {
    const after = WRAPPED_KANJI.replace(
      "第2条 私用を兼ねる出張には、\n第一条の規定を適用しない。",
      "第2条 削除",
    );
    assert.ok(redoLabels(carriedOrFail(savedFor(WRAPPED_KANJI), after)).includes("2行目"));
  });

  it("keeps 前条 on the real branch, not on a wrapped 「第1条の3日以内」 further down", () => {
    const after = WRAPPED_BRANCH.replace("宿泊費を支給する", "日当を支給する");
    assert.ok(redoLabels(carriedOrFail(savedFor(WRAPPED_BRANCH), after)).includes("第2条"));
  });

  it("keeps a recheck partial when 附則 numbers its articles again", () => {
    const after = SUPPLEMENT.replace("第5条 報告する。", "第5条 月末に報告する。");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(SUPPLEMENT), after)), ["第5条"]);
  });
});

const PARTICLE_HEAD = `${"第1条 出張には承認を要する。\n第2条 できる限り事前に申請する。\n第3条 第2条の規定にかかわらず、緊急時は事後申請を認める。\n第4条 精算する。"}${UNRELATED}`;

const NO_COMMA = WRAPPED_BRANCH.replace("第3条 災害時には、", "第3条 災害時には");

const SUPPLEMENT_BRANCH =
  "第1条 出張には旅費を支給する。\n国内出張には日当を支給する。\n第2条 前条の日当は、私用の場合には支給しない。\n第3条 精算する。\n第4条 報告する。\n第5条 保存する。\n附則\n第1条 この規程は公布の日から施行する。\n第1条の2 経過措置を定める。";

describe("carryOver: headings that only look wrapped, and numbering that starts again", () => {
  it("keeps 第2条 a heading after a finished sentence, so 第3条 is read again when it changed", () => {
    const after = PARTICLE_HEAD.replace("事前に申請する", "前日までに申請する");
    assert.ok(redoLabels(carriedOrFail(savedFor(PARTICLE_HEAD), after)).includes("第3条"));
  });

  it("reads 第3条 again when the deadline in 第1条 changed, with no comma before the wrap", () => {
    const after = NO_COMMA.replace("3日以内に行う", "5日以内に行う");
    assert.ok(redoLabels(carriedOrFail(savedFor(NO_COMMA), after)).includes("第1条の3"));
  });

  it("reads 第2条 again when the real branch body changed, with no comma before the wrap", () => {
    const after = NO_COMMA.replace("宿泊費を支給する", "日当を支給する");
    assert.ok(redoLabels(carriedOrFail(savedFor(NO_COMMA), after)).includes("第2条"));
  });

  it("reads 第2条 again when the body of the 本則 第1条 changed, though 附則 has a 第1条の2", () => {
    const after = SUPPLEMENT_BRANCH.replace("国内出張には日当", "国内出張には宿泊費");
    assert.ok(redoLabels(carriedOrFail(savedFor(SUPPLEMENT_BRANCH), after)).includes("第2条"));
  });
});

const AFTER_WRAP = `${"第1条 出張には事前申請を要する。\n第2条 出張には旅費を支給する。\n第3条 災害時には、\n第一条の手続を省略できる。\n前条の規定にかかわらず、私用の出張には支給しない。\n第4条 精算する。"}${UNRELATED}`;

const SPACED_BRANCH = `${"第1条 旅費を支給する。\n第1条の2 海外出張には宿泊費を支給する。\n海外出張には日当も支給する。\n第2条 災害時には、\n第1条 の 2の規定を適用しない。\n第3条 精算する。"}${UNRELATED}`;

const CAPTION = `${"（用語の定義）\n第1条 出張とは、業務のための旅行をいう。\n国内出張には日当を支給する。\n第2条 申請する。\n第3条 精算する。"}${UNRELATED}`;

describe("carryOver: lines after a wrapped heading, spaced branches and captions", () => {
  it("reads the line after a wrapped heading again when 第2条, its 前条, changed", () => {
    const after = AFTER_WRAP.replace("旅費を支給する", "日当を支給する");
    assert.ok(redoLabels(carriedOrFail(savedFor(AFTER_WRAP), after)).includes("5行目"));
  });

  it("reads 第2条 again when the line after a wrapped heading naming it as 前条 is removed", () => {
    const after = AFTER_WRAP.replace("\n前条の規定にかかわらず、私用の出張には支給しない。", "");
    assert.ok(redoLabels(carriedOrFail(savedFor(AFTER_WRAP), after)).includes("第2条"));
  });

  it("reads a wrapped 「第1条 の 2」 again when the branch body changed", () => {
    const after = SPACED_BRANCH.replace("日当も支給する", "交通費も支給する");
    assert.ok(redoLabels(carriedOrFail(savedFor(SPACED_BRANCH), after)).includes("第1条"));
  });

  it("keeps a recheck partial when a body line under a captioned definition changed", () => {
    const after = CAPTION.replace("国内出張には日当", "国内出張には宿泊費");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(CAPTION), after)), ["3行目"]);
  });
});
