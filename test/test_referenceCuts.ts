import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver } from "../src/core/carryOver.js";
import { unprovenBreaks } from "../src/core/lineBreaks.js";
import { continuesFlags } from "../src/core/lineScan.js";
import { lineDependencies } from "../src/core/lineDependencies.js";
import { hasReferenceShape } from "../src/core/referenceShape.js";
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

// Words that name a part, a list to come or the line before; any cut inside one must be doubted.
const REFERENCE_WORDS = [
  "前条",
  "前項",
  "前の条",
  "前の規定",
  "前段の規定",
  "柱書",
  "括弧書",
  "後段",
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
  it("makes both pieces name the line before, wherever it falls", () => {
    REFERENCE_WORDS.forEach((word) => {
      const pieces = Array.from(word);
      pieces.slice(1).forEach((_piece, index) => {
        const cut = `${pieces.slice(0, index + 1).join("")}/${pieces.slice(index + 1).join("")}`;
        const text = `第1条 旅費を支給する。/第2条 社員は${cut}により支給しない。/第3条 保存する。`;
        [1, 2].forEach((line) => assert.ok(reaches(text, line, 0), `${cut} ${line}`));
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

  it("names the target from both pieces of 規定 and 柱書 cut in two, and reads them again", () => {
    const rule =
      "第1条 旅費を支給する。/２ 前に定めた規/定にかかわらず、役員には支給しない。/第2条 記録する。";
    [1, 2].forEach((line) => assert.ok(reaches(rule, line, 0), `${line}`));
    assert.ok(redoes(rule, "旅費", "日当", ["2行目", "3行目"]));
    const opening =
      "第1条 対象者は正社員に限る。/① 国内勤務者。/② 海外勤務者は柱/書の要件を満たす場合に限る。/第2条 記録する。";
    [2, 3].forEach((line) => assert.ok(reaches(opening, line, 0), `${line}`));
    assert.ok(redoes(opening, "正社員", "契約社員", ["②（3行目）", "4行目"]));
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

describe("carryOver after a target is read again", () => {
  it("reads again a line checked before its target joined the lines read again", () => {
    const text =
      "第1条 甲。/第2条 前条による。/第3条 丙。/第4条 第1条による。/第5条 戊。/第6条 己。";
    assert.ok(redoes(text, "第1条による。", "第1条によるもの。", ["第1条", "第2条", "第4条"]));
  });

  it("keeps a line whose span was checked clean before other lines were read again", () => {
    const text =
      "第1条 社員に支給する。/申請する。/社員に支給する。/第2条 申請する。/申請する。/前項に従う。/第3条 次の各号による。/届け出る。";
    const after = textOf(text).replace(
      "第2条 申請する。\n",
      "第2条 申請する。\nは月額千円とする。\n",
    );
    const result = carryOver(savedFor(textOf(text)), splitArticles(after));
    assert.ok(result.ok);
    assert.deepEqual(
      result.carried.redo.map((article) => article.label),
      ["2行目", "第2条", "5行目", "6行目", "7行目"],
    );
  });
});

describe("a list number inside brackets", () => {
  it("is not taken to close them when proving a break, so 同条 still reaches the article before", () => {
    [
      "次の者を除く．1）学生。",
      "次のとおり。100）学生。",
      "次の各号 1）やむを得ない事由のある者。",
    ].forEach((inside) => {
      const text = `第1条 甲。/第2条 乙。/第3条 丙。/第4条 第1条の者（${inside}/２ 第2条の者。）は同条に従う。`;
      assert.deepEqual(unprovenBreaks(articlesOf(text)), [3], inside);
      assert.ok(reaches(text, 4, 0), inside);
    });
  });
});

describe("a named number inside brackets", () => {
  it("is taken as a list mark when proving a break, whatever else closes the bracket", () => {
    const text =
      "第1条 甲。/第2条 乙。/第3条 丙。/第4条 第1条の者（別表 1）を除く。/２ 第2条の者。）は同条に従う。";
    assert.deepEqual(unprovenBreaks(articlesOf(text)), [3]);
    assert.ok(reaches(text, 4, 0));
    assert.deepEqual(
      unprovenBreaks(articlesOf("第1条 旅費（別表 1）を支給する。/第2条 乙。")),
      [0],
    );
  });

  it("does not let a later list mark close the outer bracket", () => {
    const listed =
      "第1条 甲。/第2条 乙。/第3条 丙。/第4条 第1条の者（次の各号 1）やむを得ない事由のある者。/２ ";
    [
      "第2条の者（別表 1）を除く。）は同条に従う。",
      "第2条の者で申請区分が別表 1）を除き、同条に従う。",
    ].forEach((end) => {
      assert.deepEqual(unprovenBreaks(articlesOf(listed + end)), [3], end);
      assert.ok(reaches(listed + end, 4, 0), end);
    });
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 対象（次の各号 1）学生。/２ 社員。")), [0]);
  });
});

describe("a named number in one bracket", () => {
  const listed =
    "第1条 甲。/第2条 乙。/第3条 丙。/第4条 第1条の者（次の各号 1）やむを得ない事由のある者。/２ 第2条の者。）は同条に従";
  it("does not close an earlier bracket because a later one is left open", () => {
    [
      `${listed}い旅費（別表 1）を請求できる。`,
      `${listed}う。/第5条 旅費（別表 1）を支給する。`,
    ].forEach((text) => {
      assert.ok(unprovenBreaks(articlesOf(text)).includes(3), text);
      assert.ok(reaches(text, 4, 0), text);
    });
  });

  it("is a possible list mark however long its number runs", () => {
    const text = `第1条 甲。/第2条 乙。/第3条 丙。/第4条 第1条の者（次の者を除く ${"1".repeat(25)}）学生。/２ 第2条の者。）は同条に従う。`;
    assert.deepEqual(unprovenBreaks(articlesOf(text)), [3]);
    assert.ok(reaches(text, 4, 0));
  });
});

describe("continuesFlags", () => {
  it("counts only the characters that are not spaces toward the window", () => {
    const text = `第1条 社員（除外事項${" ".repeat(22)}1）やむを得ない事情。/第2条 乙。`;
    assert.deepEqual(continuesFlags(articlesOf(text)), [true, true]);
  });
});

describe("the break table main used", () => {
  it("doubts a word cut at a break that is proved", () => {
    const text = "第1条 甲。/① 柱/② 書の要件。/第2条 乙。";
    assert.deepEqual(unprovenBreaks(articlesOf(text)), []);
    assert.deepEqual(lineDependencies(articlesOf(text)), [
      [],
      [{ from: 0, to: 3 }],
      [{ from: 0, to: 3 }],
      [],
    ]);
  });
});

describe("unprovenBreaks after a paragraph number out of order", () => {
  it("takes the numbering up again from the highest number seen", () => {
    const text = "第1条 甲。/３ 乙。/２ 丙。/３ 前項に従う。";
    assert.deepEqual(unprovenBreaks(articlesOf(text)), [0, 1, 2]);
  });
});

describe("unprovenBreaks after a list item", () => {
  it("does not prove a break before a paragraph when the item holds a reference", () => {
    const text =
      "第1条 甲。/第2条 乙。/第3条 次の者。/① 第1条の者は区分/２ 記載の者（第2条の者を除く。）に限り同条に従う。";
    assert.deepEqual(unprovenBreaks(articlesOf(text)), [3]);
    assert.ok(reaches(text, 4, 0));
  });
});
