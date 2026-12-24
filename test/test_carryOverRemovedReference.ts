import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver, type Carried, type SavedWork } from "../src/core/carryOver.js";
import { lineMarkSchema } from "../src/core/state.js";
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

  it("reads the lines before again when a ただし line after them was removed", () => {
    const before = "第1条 申請する。\n国内は届け出る。\nただし近場を除く。\n第2条 精算する。";
    const after = "第1条 申請する。\n国内は届け出る。\n第2条 精算する。";
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第1条", "2行目"]);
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
    // 第1条 after 第2条 may be a mention, so reading everything again also reads the line again.
    const result = carryOver(savedFor(before), splitArticles(after));
    assert.ok(!result.ok || redoLabels(result.carried).includes("3行目"));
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

// What a save file holds, read back the way loading it does.
const throughSaveFile = (work: SavedWork): SavedWork => ({
  ...work,
  lines: work.lines?.map((mark) => lineMarkSchema.parse(JSON.parse(JSON.stringify(mark)))),
});

const NAMED_AND_MISSING = `${"第1条 出張には旅費を支給する。\n第2条 前条の規定にかかわらず、第99条の場合を除き、私用には支給しない。\n第3条 精算する。"}${UNRELATED}`;

describe("carryOver: where lines pointed, kept through a save file over two changes", () => {
  it("keeps a slot that names a line and one that names none through the save file", () => {
    const leansOn = throughSaveFile(savedFor(NAMED_AND_MISSING)).lines?.[1]?.leansOn;
    assert.deepEqual(leansOn, [[{ from: 0, to: 0 }], []]);
  });

  it("reads the moved 第1条 again when the words naming it go, after a line was added above", () => {
    const first = `この規程は出張について定める。\n${NAMED_AND_MISSING}`;
    const carried = carriedOrFail(throughSaveFile(savedFor(NAMED_AND_MISSING)), first);
    assert.deepEqual(redoLabels(carried), ["1行目"]);
    const second = first.replace("前条の規定にかかわらず、", "");
    assert.deepEqual(redoLabels(carriedOrFail(throughSaveFile(savedFor(first)), second)), [
      "第1条",
      "第2条",
    ]);
  });
});
