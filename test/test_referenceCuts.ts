import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver } from "../src/core/carryOver.js";
import { unprovenBreaks } from "../src/core/lineBreaks.js";
import { lineDependencies } from "../src/core/lineDependencies.js";
import { hasReferenceShape, mayCutReference } from "../src/core/referenceShape.js";
import { savedFor } from "./savedWork.js";

// Lines are written with / between them, so each case reads as one line of text.
const textOf = (text: string): string => text.split("/").join("\n");
const articlesOf = (text: string) => splitArticles(textOf(text));

const reaches = (text: string, line: number, target: number): boolean =>
  (lineDependencies(articlesOf(text))[line] ?? []).some(
    (span) => span.from <= target && target <= span.to,
  );

// The edited text reads every line again, or reads the given lines again.
const redoes = (text: string, from: string, to: string, lines: readonly string[]): boolean => {
  const result = carryOver(savedFor(textOf(text)), splitArticles(textOf(text).replace(from, to)));
  if (!result.ok) return true;
  const labels = result.carried.redo.map((article) => article.label);
  return lines.every((label) => labels.includes(label));
};

describe("hasReferenceShape", () => {
  it("reads the words that name a part or a list to come", () => {
    ["前の条による", "当該規定による", "次に定める", "以下のとおり", "第3条", "3行目"].forEach(
      (text) => assert.equal(hasReferenceShape(text), true, text),
    );
  });

  it("leaves ordinary words that share a character with them alone", () => {
    ["当該職員の遺族", "出張の前に申請する", "以下", "次第"].forEach((text) =>
      assert.equal(hasReferenceShape(text), false, text),
    );
  });
});

describe("mayCutReference", () => {
  it("doubts a cut by the character beside it alone, so a word nobody listed is doubted too", () => {
    [
      ["第2条 前", "段の規定"],
      ["規定の", "条に従う"],
      ["当該", "職員"],
    ].forEach(([before = "", after = ""]) =>
      assert.equal(mayCutReference(before, after), true, `${before}/${after}`),
    );
  });

  it("doubts a cut with a piece of a reference word beside it", () => {
    [
      ["第2条 前", "の条の規定"],
      ["手当は次", "に定めるとおり"],
      ["手当は以下", "のとおり"],
      ["手当は以下の", "とおり"],
      ["当該", "規定を準用する"],
      ["当", "該規定"],
      ["第1条の", "2に該当する"],
      ["第1条の1", "2に該当する"],
      ["役員はただ", "し書による"],
      ["本規程の１行", "目による"],
      ["前の", "条による"],
    ].forEach(([before = "", after = ""]) =>
      assert.equal(mayCutReference(before, after), true, `${before}/${after}`),
    );
  });

  it("leaves a cut between ordinary words alone", () => {
    [
      ["はじめに", "社員は出張の前に申請する。"],
      ["第2条 申請後、", "3日以内に届け出る。"],
      ["社員", "に支給する。"],
      ["研修中の者を除く。", "）に支給する。"],
      ["", ""],
    ].forEach(([before = "", after = ""]) =>
      assert.equal(mayCutReference(before, after), false, `${before}/${after}`),
    );
  });
});

// Words that name a part, a list to come or the line before; any cut inside one must be doubted.
const REFERENCE_WORDS = [
  "前条",
  "前項",
  "前の条",
  "前の規定",
  "前段の規定",
  "次条",
  "次の各号",
  "次に定める",
  "次に掲げる",
  "同項",
  "本条",
  "当該規定",
  "各号",
  "第3条",
  "第二項",
  "3行目",
  "以下のとおり",
  "以下の各号",
  "ただし",
  "但し書",
  "この場合",
  "なお",
];

describe("every cut inside a reference word", () => {
  it("is doubted, wherever it falls", () => {
    REFERENCE_WORDS.forEach((word) => {
      const pieces = Array.from(word);
      pieces.slice(1).forEach((_piece, index) => {
        const before = `社員は${pieces.slice(0, index + 1).join("")}`;
        const after = `${pieces.slice(index + 1).join("")}により支給する。`;
        assert.equal(mayCutReference(before, after), true, `${before}/${after}`);
      });
    });
  });
});

describe("references cut by a break the reading cannot prove", () => {
  it("names the target from both pieces, and reads them again when it changes", () => {
    const relative = "第1条 旅費を支給する。/第2条 前/の条の規定を準用する。/第3条 保存する。";
    [1, 2].forEach((line) => assert.ok(reaches(relative, line, 0), `${line}`));
    assert.ok(redoes(relative, "支給する", "支給しない", ["第2条", "3行目"]));
    const listed =
      "第1条 目的を定める。/第2条 手当の支給額は次/に定めるとおりとする。/① 国内は千円。/② 海外は二千円。/第3条 保存する。";
    [1, 2].forEach((line) => assert.ok(reaches(listed, line, 3), `${line}`));
    assert.ok(redoes(listed, "国内", "近隣", ["第2条", "3行目"]));
    [
      "第1条 目的を定める。/第2条 手当の支給額は以下/のとおりとする。/① 国内は千円。/② 海外は二千円。/第3条 保存する。",
      "第1条 旅費を支給する。/第2条 当該/規定を準用する。/第3条 保存する。",
    ].forEach((text) =>
      [1, 2].forEach((line) => assert.ok(reaches(text, line, 0), `${text} ${line}`)),
    );
  });

  it("names the target from both pieces of 前の規定 and 前段の規定, wherever the cut falls", () => {
    ["前の/規定", "前の規/定", "前段/の規定", "前段の規/定"].forEach((word) => {
      const text = `第1条 旅費を支給する。/２ ${word}にかかわらず、役員には支給しない。/第2条 記録する。`;
      [1, 2].forEach((line) => assert.ok(reaches(text, line, 0), `${word} ${line}`));
    });
  });

  it("names every line from a run whose cut may split a word the reading does not list", () => {
    const text = "第1条 旅費を支給する。/第2条 前/段の規定を準用する。/第3条 保存する。";
    [1, 2].forEach((line) => assert.ok(reaches(text, line, 0), `${line}`));
  });

  it("names every line from a run that holds a number it could not read", () => {
    assert.ok(
      reaches("第10条 海外/勤務者は除く。/第一〇条 海外勤務者に支給する。/第11条 精算する。", 1, 2),
    );
  });

  it("names every line from a run that holds a number written twice", () => {
    const appended =
      "第1条 海外勤務者に支給する。/第2条 記録する。/附則/第1条 （海外/勤務手当）の規定を準用する。";
    assert.ok(reaches(appended, 4, 0));
    const leading =
      "第1条（海外/勤務手当）の規定を準用する。/（海外勤務手当）/第1条 海外勤務者に支給する。/第2条 保存する。";
    assert.ok(reaches(leading, 1, 3));
  });
});

describe("numbers that cannot start a part", () => {
  it("does not prove a break before a paragraph number that skips one, or a bare part number", () => {
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/３ 乙。")), [0]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/２ 乙。")), []);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/第2条 2項まで。")), [0]);
  });
});
