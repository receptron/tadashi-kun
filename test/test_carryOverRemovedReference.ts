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

const EXCEPTION =
  "第1条 出張には旅費を支給する。\n第2条 前条の規定にかかわらず、私用を兼ねる出張の旅費は、支給しない。\n第3条 精算する。";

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
    const before =
      "第1条 出張には旅費を支給する。\n第2条 私用を兼ねる出張について定める。\n前条の規定にかかわらず、私用を兼ねる出張には支給しない。\n第3条 精算する。";
    const after =
      "第1条 出張には旅費を支給する。\n前条の規定にかかわらず、私用を兼ねる出張には支給しない。\n第3条 精算する。";
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第1条", "2行目"]);
  });

  it("reads a kept line again when the article it named was removed", () => {
    const before = "第1条 申請する。\n第2条 精算する。\n第3条 第2条の場合は報告する。";
    const after = "第1条 申請する。\n第3条 第2条の場合は報告する。";
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(before), after)), ["第3条"]);
  });

  it("leaves the article alone when the line pointing at it is kept", () => {
    const after = EXCEPTION.replace("精算する", "清算する");
    assert.deepEqual(redoLabels(carriedOrFail(savedFor(EXCEPTION), after)), ["第3条"]);
  });

  it("still carries over a save that does not record what its lines pointed at", () => {
    const after = EXCEPTION.replace("前条の規定にかかわらず、", "");
    assert.deepEqual(redoLabels(carriedOrFail(withoutLeaning(savedFor(EXCEPTION)), after)), [
      "第2条",
    ]);
  });

  it("ignores a recorded line that is not in the save", () => {
    const work = savedFor(EXCEPTION);
    const lines = work.lines?.map((mark) => ({
      ...mark,
      leansOn: [{ from: 7, to: Number.MAX_SAFE_INTEGER }],
    }));
    const after = EXCEPTION.replace("前条の規定にかかわらず、", "");
    assert.deepEqual(redoLabels(carriedOrFail({ ...work, lines }, after)), ["第2条"]);
  });
});
