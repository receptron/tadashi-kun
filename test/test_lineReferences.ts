import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { lineDependencies, lineReferences, type Span } from "../src/core/lineDependencies.js";

const referencesOf = (text: string): Span[][][] => lineReferences(splitArticles(text));

const line = (index: number): Span => ({ from: index, to: index });

const BRANCHED =
  "第1条 支給する。\n第1条の2 宿泊費を支給する。\n第2条 前条に従う。\n第3条 精算する。";

describe("lineReferences with branch articles", () => {
  it("takes 前条 of 第2条 to be 第1条の2, and 前条 of 第1条の2 to be 第1条", () => {
    const references = referencesOf(BRANCHED.replace("宿泊費を支給する。", "前条に従う。"));
    assert.deepEqual(references[1], [[line(0)]]);
    assert.deepEqual(references[2], [[line(1)]]);
  });

  it("takes 前条 of 第2条 to be the last branch of 第1条, and the article written before it", () => {
    assert.deepEqual(referencesOf(`${BRANCHED}\n第1条の3 宿泊の例外を定める。`)[2], [
      [line(4), line(1)],
    ]);
  });

  it("takes 次条 of 第1条 to be 第1条の2, and of the last branch to be the next article", () => {
    const text = "第1条 次条に従う。\n第1条の2 次条に従う。\n第2条 精算する。";
    const references = referencesOf(text);
    assert.deepEqual(references[0], [[line(1)]]);
    assert.deepEqual(references[1], [[line(2)]]);
  });

  it("lists the branch and its base when one exists, and the base article otherwise", () => {
    const text = `${BRANCHED}\n第4条 第1条の2及び第3条の2日以内に従う。`;
    assert.deepEqual(referencesOf(text)[4], [[line(0), line(1)], [line(3)]]);
  });

  it("keeps 第1条 and 第1条の2 apart", () => {
    const text =
      "第1条 支給する。\n第1条の2 宿泊費を支給する。\n第2条 第1条の規定にかかわらず、支給しない。";
    assert.deepEqual(referencesOf(text)[2], [[line(0)]]);
  });
});

describe("lineReferences with numbered items", () => {
  const text =
    "第1条 支給する。\n第2条 例外を定める。\n① 第1条の規定にかかわらず、私用には支給しない。\n第3条 精算する。";

  it("reads an item that begins with 第1条 as naming 第1条, not as starting it", () => {
    assert.deepEqual(referencesOf(text)[2], [[line(0)]]);
  });

  it("keeps the item inside the article it is listed under", () => {
    const dependencies = lineDependencies(
      splitArticles(text.replace("第3条 精算する。", "第3条 前条に従う。")),
    );
    assert.deepEqual(dependencies[3], [{ from: 1, to: 2 }]);
  });

  it("keeps a mention of the item's own article", () => {
    const own =
      "第1条 旅費を支給する。\n① 第1条第1項の規定にかかわらず、私用には支給しない。\n第2条 精算する。";
    assert.deepEqual(referencesOf(own)[1], [[{ from: 0, to: 1 }]]);
  });
});

describe("lineReferences when a mention could name more than one article", () => {
  it("lists both 第1条 and 第1条の3 for 「第1条の3日以内」 when 第1条の3 exists", () => {
    const text =
      "第1条 申請は3日以内に行う。\n第1条の3 海外出張には事前承認を要する。\n第2条 第1条の3日以内の期限は、災害時には適用しない。";
    assert.deepEqual(referencesOf(text)[2], [[line(0), line(1)]]);
  });

  it("reads 「第1条の20項」 as 第1条, not as 第1条の2", () => {
    const text = "第1条 条件を定める。\n第1条の2 承認を要する。\n第2条 第1条の20項の規定に従う。";
    assert.deepEqual(referencesOf(text)[2], [[line(0)]]);
  });

  it("lists every heading of an article number written twice, each on its own", () => {
    const text =
      "第1条 旅費を支給する。\n国内出張には日当を支給する。\n第2条 前条の日当は、私用には支給しない。\n第3条 報告する。\n附則\n第1条 施行する。";
    assert.deepEqual(referencesOf(text)[2], [[{ from: 0, to: 1 }, line(5)]]);
  });
});

describe("lineReferences with gaps, unusual headings and wrapped lines", () => {
  it("steps to the article that exists when numbers have a gap", () => {
    const text = "第1条 次条に従う。\n第1条の3 前条に従う。\n第2条 精算する。";
    const references = referencesOf(text);
    assert.deepEqual(references[0], [[line(1)]]);
    assert.deepEqual(references[1], [[line(0)]]);
  });

  it("takes 前条 of 第2条の2 to be 第1条 when there is no 第2条, and 次条 of 第1条 to be 第2条の2", () => {
    const text =
      "第1条 次条に従う。\n第2条の2 前条の規定にかかわらず、支給しない。\n第3条 精算する。";
    const references = referencesOf(text);
    assert.deepEqual(references[0], [[line(1)]]);
    assert.deepEqual(references[1], [[line(0)]]);
  });

  it("still takes a plain line beginning with 第〇条 as that article", () => {
    const text = "第〇条 共通の条件を定める。\n第1条 前条の条件を適用する。\n第2条 精算する。";
    assert.deepEqual(referencesOf(text)[1], [[line(0)]]);
  });

  it("lets a heading after an open sentence also name its number (「第1条の3日以内」)", () => {
    const text =
      "第1条 申請は3日以内に行う。\n第2条 災害時には\n第1条の3日以内の期限を適用しない。\n第3条 前条に従う。";
    const references = referencesOf(text);
    assert.deepEqual(references[2], [[line(0)]]);
    assert.deepEqual(references[3], [[{ from: 1, to: 2 }, line(2)]]);
  });

  it("lets a wrapped 「第一条の規定」 name the other 第1条, the body included", () => {
    const text =
      "第1条 旅費を支給する。\n国内出張には日当を支給する。\n第2条 私用を兼ねる出張には、\n第一条の規定を適用しない。\n第3条 精算する。";
    assert.deepEqual(referencesOf(text)[3], [[{ from: 0, to: 1 }]]);
  });

  it("does not take a heading after a finished sentence as a wrapped line (「できる限り」)", () => {
    const text =
      "第1条 承認を要する。\n第2条 できる限り事前に申請する。\n第3条 第2条の規定にかかわらず、事後申請を認める。";
    const references = referencesOf(text);
    assert.deepEqual(references[1], []);
    assert.deepEqual(references[2], [[line(1)]]);
  });

  it("takes 前条 under 附則 numbering to be both the 第1条 by number and the article written before", () => {
    const text =
      "第1条 旅費を支給する。\n国内出張には日当を支給する。\n第2条 前条の日当は、私用には支給しない。\n第3条 報告する。\n附則\n第1条 施行する。\n第1条の2 経過措置を定める。";
    assert.deepEqual(referencesOf(text)[2], [[line(6), { from: 0, to: 1 }]]);
  });
});

describe("lineReferences for lines after a heading that may be wrapped", () => {
  it("lets a line after a wrapped 「第一条」 belong to 第3条 too, so its 前条 reaches 第2条", () => {
    const text =
      "第1条 事前申請を要する。\n第2条 旅費を支給する。\n第3条 災害時には、\n第一条の手続を省略できる。\n前条の規定にかかわらず、私用には支給しない。\n第4条 精算する。";
    assert.deepEqual(referencesOf(text)[4], [[line(1), { from: 2, to: 4 }]]);
  });

  it("reads a wrapped 「第1条 の 2」 with its spaces as naming 第1条の2", () => {
    const text =
      "第1条 旅費を支給する。\n第1条の2 宿泊費を支給する。\n日当も支給する。\n第2条 災害時には、\n第1条 の 2の規定を適用しない。\n第3条 精算する。";
    assert.deepEqual(referencesOf(text)[4], [[line(0), { from: 1, to: 2 }]]);
  });

  it("does not let a heading after a caption point at its own article", () => {
    const text =
      "（用語の定義）\n第1条 出張とは、業務のための旅行をいう。\n国内出張には日当を支給する。\n第2条 申請する。";
    assert.deepEqual(referencesOf(text)[1], [[]]);
  });
});
