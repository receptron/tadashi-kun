import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { linesRunTogether, unprovenBreaks } from "../src/core/lineBreaks.js";
import { lineDependencies } from "../src/core/lineDependencies.js";

// Lines are written with / between them, so each case reads as one line of text.
const articlesOf = (text: string) => splitArticles(text.split("/").join("\n"));
const PREFIX = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 ";

const namesAll = (text: string, line: number): boolean => {
  const articles = articlesOf(text);
  const spans = lineDependencies(articles)[line] ?? [];
  return spans.some((span) => span.from === 0 && span.to === articles.length - 1);
};

const names = (text: string, line: number, target: number): boolean =>
  (lineDependencies(articlesOf(text))[line] ?? []).some(
    (span) => span.from <= target && target <= span.to,
  );

describe("which line breaks are proved to fall between sentences", () => {
  it("proves a break after a full stop, a title or 附則 with every bracket closed", () => {
    assert.deepEqual(
      unprovenBreaks(articlesOf("第1条 甲。/（目的）/第2条 乙。/附則/１ 施行。")),
      [],
    );
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲（乙。/丙）。/第2条 丁。")), [0]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 「甲。」/第2条 乙。")), []);
  });

  it("proves a break after an item that ends in a noun before a new item, paragraph or article", () => {
    [
      "第1条 次の各号。/① 氏名/② 登録番号/第2条 届け出る。",
      "第1条 次の各号。/① 氏名/２ 前項の者。",
      "第1条 次の各号。/① 氏名/② 住所。",
    ].forEach((text) => assert.deepEqual(unprovenBreaks(articlesOf(text)), [], text));
  });

  it("leaves a break after an item open when the item or the next line may run on", () => {
    [
      ["第1条 次の各号。/① 社員で/② 役員。", [1]],
      ["第1条 次の各号。/① 本規程/第二条。", [1]],
      ["第1条 次の各号。/① 第1号/第2項による。", [1]],
      ["第1条 次の各号。/① 第1号/２ 前項の者。", [1]],
      ["第1条 次の各号。/① 本規程/② 記録。", [1]],
      ["第1条 次の各号。/① 氏名/２ の者。", [1]],
      ["第1条 次の各号。/① 氏名/第2条の規定による。", [1]],
      ["第1条 次の各号。/① 氏名/届け出る。", [1]],
    ].forEach(([text, breaks]) =>
      assert.deepEqual(unprovenBreaks(articlesOf(String(text))), breaks, String(text)),
    );
  });

  it("leaves a break open before an article whose words run on from its number", () => {
    assert.deepEqual(
      unprovenBreaks(articlesOf("第1条 支給する。/第2条違反の場合は支給しない。")),
      [0],
    );
  });

  it("joins the lines on either side of each open break into one run", () => {
    assert.deepEqual(linesRunTogether(5, [1, 2]), [[0], [1, 2, 3], [4]]);
    assert.deepEqual(linesRunTogether(3, []), [[0], [1], [2]]);
    assert.deepEqual(linesRunTogether(0, []), []);
  });
});

describe("what a line names when a break is not proved", () => {
  it("names every line from each line that refers to anything", () => {
    [
      [
        `${PREFIX}次の各号とする。/① 社員（学生を除く。/第1条違反の者を除く。）とする。/② 役員。/２ 前項に従う。`,
        7,
      ],
      [`${PREFIX}支給する。/第1条違反の場合は支給しない。/２ 前項による。`, 5],
      [`${PREFIX}次の各号に掲げる規定を準用する。/① 第1条括弧書から本内規/第3条まで。`, 4],
      [`${PREFIX}対象者は次の各号とする。/① 対象（第1条の/2）を含む。/第1条の2 支給。`, 4],
      [
        `${PREFIX}次の各号とする。/① 第1条の者は、別表/１ に掲げる者（第2条の者を除く。）に限り同条の給付を受ける。`,
        5,
      ],
      [`${PREFIX}第1条の者（次の者を除く：1）学生。/２ 第2条の者。）は同条に従う。`, 4],
    ].forEach(([text, line]) => assert.ok(namesAll(String(text), Number(line)), String(text)));
  });

  it("names every line from the lines a reference may be cut across, even with no other reference", () => {
    const text = "第1条 甲。/第2条 これは前/条に従う。/第3条 丙。";
    assert.ok(namesAll(text, 1));
    assert.ok(namesAll(text, 2));
    assert.ok(!namesAll(text, 0));
  });

  it("keeps lines that refer to nothing outside a run free of any reference", () => {
    const text = "第1条 甲。/第2条 これは前/条に従う。/第3条 丙。";
    assert.deepEqual(lineDependencies(articlesOf(text))[3], []);
  });
});

describe("words that name a place next to other words", () => {
  it("reads 前条 and 次条 before 例 or 件", () => {
    assert.ok(names(`${PREFIX}前条例外規定を準用する。`, 3, 2));
    assert.ok(names(`${PREFIX}前項目による。/２ 次条件による。/第5条 戊。`, 4, 5));
  });

  it("still reads 本条例 and 同条件 as words of their own", () => {
    assert.deepEqual(lineDependencies(articlesOf(`${PREFIX}本条例による。`))[3], []);
  });

  it("reads a branch whose digits change script before a paragraph as the branch too", () => {
    ["第1条の２二項", "第1条の二2項"].forEach((mention) =>
      assert.ok(names(`${PREFIX}${mention}を準用する。/第1条の2 丁。`, 3, 4), mention),
    );
  });
});
