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
    // A 。 before a closer may sit inside a bracket the sentence goes on after (（甲を除く。）\nから).
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 「甲。」/第2条 乙。")), [0]);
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

describe("shapes that once missed a line they name", () => {
  const P4 = `${PREFIX}支給する。/`;

  it("names every line through a 。 that closes a bracket before the range goes on", () => {
    const text = `${PREFIX}第1条（甲を除く。）/から本規程第3条までを準用する。`;
    [3, 4].forEach((line) => assert.ok(namesAll(text, line), String(line)));
  });

  it("does not take a number run into its words, or run on after a title, as an article", () => {
    [
      `${P4}第1条該当者は除く。/２ 前項による。`,
      `${P4}第1条（適用範囲）違反の場合は除く。/２ 前項による。`,
      `${P4}第1条 （適用範囲）違反の場合は除く。/２ 前項による。`,
      `${P4}第1条 違 反の場合は除く。/２ 前項による。`,
      `${P4}① 第1条括弧書から本内規/第3条本文まで。`,
      `${P4}① 第1条括弧書から本内規/第3条 本文まで。`,
    ].forEach((text) => assert.ok(namesAll(text, 5), text));
  });

  it("names every line from each line a mention may be cut across", () => {
    [`${P4}第1条/違反の場合は除く。`, `${P4}第1条違/反の場合は除く。`].forEach((text) =>
      [4, 5].forEach((line) => assert.ok(namesAll(text, line), `${text} ${line}`)),
    );
  });

  it("does not take a number after 別表 or a long run of spaces as a paragraph", () => {
    [
      `${PREFIX}次の各号とする。/① 第1条の者は、別表/１  に掲げる者（第2条の者を除く。）に限り同条の給付を受ける。`,
      `${PREFIX}次の各号とする。/① 第1条の者は、別表/１ 記載の者（第2条の者を除く。）に限り同条の給付を受ける。`,
    ].forEach((text) => assert.ok(namesAll(text, 5), text));
  });

  it("names every line from a cut word that names no line the reading knows", () => {
    const text = "第1条 甲。/第2条 次/条による。/第/3条 丙。";
    [1, 2, 3, 4].forEach((line) => assert.ok(namesAll(text, line), String(line)));
  });

  it("names every line from a proviso cut across lines after an item", () => {
    const text = "第1条 甲。/第2条 乙。/① 社員/② 役員/ただ/し、いずれも常勤に限る。";
    [3, 4, 5].forEach((line) => assert.ok(namesAll(text, line), String(line)));
  });

  it("leaves a run that names nothing out of it", () => {
    const text = "目的を定める。/はじめに/社員は出張の前に申請する。";
    assert.deepEqual(lineDependencies(articlesOf(text)), [[], [], []]);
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
  it("reads 前条・前項・前N条・次条・次項 before another word", () => {
    assert.ok(names(`${PREFIX}前条例外規定を準用する。`, 3, 2));
    assert.ok(names(`${PREFIX}丁。/２ 前項目による。`, 4, 3));
    assert.ok(names(`${PREFIX}前二条例による。`, 3, 1));
    assert.ok(names(`${PREFIX}次項目による。/２ 丁。`, 3, 4));
    assert.ok(names(`${PREFIX}次条件による。/第5条 戊。`, 3, 4));
  });

  it("still reads 本条例 and 同条件 as words of their own", () => {
    ["本条例による。", "同条件による。"].forEach((words) =>
      assert.deepEqual(lineDependencies(articlesOf(`${PREFIX}${words}`))[3], [], words),
    );
  });

  it("reads digits run together before a paragraph or item as a shorter branch too", () => {
    ["第1条の２二項", "第1条の二2項", "第1条の22項", "第1条の二二項", "第1条の22号"].forEach(
      (mention) =>
        assert.ok(names(`第1条 甲。/第1条の2 乙。/第2条 ${mention}を準用する。`, 2, 1), mention),
    );
    assert.ok(names("第1条 甲。/第1条の123 乙。/第2条 第1条の1234項による。", 2, 1));
    const text = "第1条 甲。/第1条の1 乙。/第1条の12 丙。/第2条 第1条の123項を準用する。";
    assert.ok(names(text, 3, 1));
    assert.ok(names(text, 3, 2));
  });
});

describe("numbers that do not carry on the numbering", () => {
  const P = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 丁。/";

  it("proves a break before a number only when it carries on the numbering", () => {
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/第3条 乙。/第2条 丙。")), [1]);
    assert.deepEqual(unprovenBreaks(articlesOf("第2条 甲。/第1条の2 乙。")), [0]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/第1条の2 乙。/第2条 丙。")), []);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/附則/第1条 乙。")), []);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 次の者。/① 社員/１ 記載の者。")), [1]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 次の者。/① 社員/２ 記載の者。")), []);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/２ 乙。/２ 丙。")), [1]);
  });

  it("does not prove a break after an article that holds only its title", () => {
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 （目的）/本規程は定める。/第2条 乙。")), [0]);
    assert.deepEqual(unprovenBreaks(articlesOf("（目的）/第1条 本規程は定める。")), []);
  });

  it("does not prove a break after an item holding a reference before a numbered line", () => {
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 次の者。/① 第2条の社員/第2条 乙。")), [1]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 次の者。/① 社員/第2条 乙。")), []);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 次の者。/① 第2条の社員/② 役員")), []);
  });

  it("checks each part of a clean start on its own", () => {
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/第2条 （対象）違反の者。")), [0]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲．/第2条 乙。")), []);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 次の者。/① 第1号/② 役員。")), [1]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/第2条 違反の場合。")), [0]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/第2条 違 反の場合。")), [0]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/第2条該当者は除く。")), [0]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/第2条 該当者は除く。")), []);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/① 別表/２ 記載の者。")), [1]);
    // A number that goes back does not move the numbering, so the articles after 第4条 stay doubtful.
    assert.deepEqual(
      unprovenBreaks(articlesOf("第1条 甲。/第4条 乙。/第2条 丙。/第3条 丁。")),
      [1, 2],
    );
    assert.deepEqual(
      unprovenBreaks(articlesOf("第1条 甲。/第4条 乙。/第2条 丙。/第5条 丁。")),
      [1],
    );
  });

  it("does not prove a break before words that carry on from a number, or after 別添", () => {
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/第2条 第2項まで準用する。")), [0]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 甲。/第2条 二以上の者。")), []);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 次の者。/① 社員は別添/２ 記載の者。")), [1]);
    assert.deepEqual(unprovenBreaks(articlesOf("第1条 次の者。/① 社員は本部/２ 記載の者。")), []);
  });

  it("names every line from a mention that looks like an article going back", () => {
    [
      `${P}第1条 （適用）/から本規程第3条まで。`,
      `${P}第1条 （適用）/違反の場合。`,
      `${P}第1条 該当者は除く。/２ 前項による。`,
      `${P}第1条 （適用（特例））違反の者を除く。`,
      `${P}第1条 ［支給］違反の者。`,
      `${P}第1条 違/反の場合。`,
      `${P}① 第1条括弧書から本内規/第3条 第2項まで。`,
      `${P}① 第1条の者は、別添/１ 記載の者（第2条の者を除く。）に限り同条の給付を受ける。`,
    ].forEach((text) => assert.ok(namesAll(text, 4), text));
    assert.ok(namesAll("第1条違反の者は除く。/第1条 甲。", 0));
  });
});

describe("references cut across lines", () => {
  it("names every line from both pieces of a branch number cut after its first digit", () => {
    [
      "第1条の1/2に該当する者は対象外とする。/第1条の12 海外勤務者に支給する。/第2条 記録する。",
      "第1条の2/0に該当する者を除く。/第1条の20 支給する。/第2条 記録する。",
    ].forEach((text) =>
      [0, 1].forEach((line) => assert.ok(namesAll(text, line), `${text} ${line}`)),
    );
    assert.ok(namesAll("第1条/の2に従う。/第1条の2 支給する。", 1));
    assert.deepEqual(
      lineDependencies(articlesOf("第1条 社員/に支給する。/第2条 記録する。"))[0],
      [],
    );
  });

  it("names every line from a branch number that opens a run, which may be a mention", () => {
    const text =
      "第3条 出張手当として２万円を支給する。/第３条の２ 万円の/一部を前払いできる。/第4条 記録する。";
    [1, 2].forEach((line) => assert.ok(namesAll(text, line), `${line}`));
    [1, 0].forEach((line) =>
      assert.ok(
        namesAll("第1条の/2に該当する者を除く。/第1条の2 支給する。/第2条 記録する。", line),
        `${line}`,
      ),
    );
  });

  it("reads each word that marks a reference when it is cut across lines", () => {
    [
      "第1条 甲。/第2条 申請者は次に/掲げる書類を提出する。/① 申請書。",
      "第1条 甲。/第2条 本規程の１行/目による。",
    ].forEach((text) =>
      [1, 2].forEach((line) => assert.ok(namesAll(text, line), `${text} ${line}`)),
    );
  });
});

// Line, then the line it truly names, in texts where a number moves or hides the articles after it.
const SHIFTED_STRUCTURES = [
  ["第1条 甲。/第二条 乙。/附則/第２条 該当者は経過措置の対象とする。", 3, 1],
  ["第1条 甲。/第二条 乙。/附則/第２条 ［支給］違反の者を除く。", 3, 1],
  ["第1条 附則に定める特例を適用する。/第3条 該当者は除く。/附則/第三条 対象者を定める。", 1, 3],
  ["第3条 住所及び年齢を要件とする。/第３条の２ つの要件を満たす者に限る。", 1, 0],
  ["第3条 住所及び年齢を要件とする。/第３条の２ つの要件を/満たす者に限る。", 1, 0],
  ["第1条 申請する。/第10条 該当者は除く。/第一〇条 対象者を定める。", 1, 2],
  ["第10条該当者は除く。/第一〇条 対象者を定める。", 0, 1],
  [
    "第1条 甲。/第二条 乙。/附則/第1条 この規程は公布の日から施行する。/第２条 該当者は除く。/２ 前項による。",
    5,
    3,
  ],
  ["第3条 住所及び年齢を要件とする。/第３条の２ つの要件を満たす者に限る。/2 前項による。", 2, 0],
  [
    "第3条 次の各号を要件とする。/① 国内に住所を有すること。/② 成人であること。/第３条の２ つの要件を満たす者に限る。",
    3,
    2,
  ],
] as const;

describe("numbers written on more than one line, or read as something else", () => {
  const P = "第1条 甲。/第2条 乙。/第3条 丙。/第4条 丁。/";
  const reaches = (text: string, line: number, target: number): boolean =>
    (lineDependencies(articlesOf(text))[line] ?? []).some(
      (span) => span.from <= target && target <= span.to,
    );

  it("names every line from a number repeated after 附則, a count after a branch, or a missed head", () => {
    SHIFTED_STRUCTURES.forEach(([text, line, target]) =>
      assert.ok(reaches(text, line, target), text),
    );
  });

  it("keeps a branch whose words do not start with a count", () => {
    assert.deepEqual(unprovenBreaks(articlesOf("第3条 甲。/第3条の2 この規程は定める。")), []);
    assert.deepEqual(unprovenBreaks(articlesOf("第3条 甲。/第3条の2 つの要件。")), [0]);
  });

  it("names every line from each line that writes the same number, however it is spelt", () => {
    const text = "第1条 甲。/第2条 乙。/第3条 丙。/第二条 該当者は除く。";
    [1, 3].forEach((line) => assert.ok(namesAll(text, line), String(line)));
    assert.ok(!namesAll(text, 0));
  });

  it("names every line from an article that holds only its title and runs into the next line", () => {
    const text = `${P}第5条 （適用）/から本規程第3条まで。`;
    [4, 5].forEach((line) => assert.ok(namesAll(text, line), String(line)));
  });

  it("names every line from words cut after 当 or a check mark", () => {
    [`${P}当/条による。`, `${P}当/項による。`, `${P}☑ 申請/済み。`].forEach((text) =>
      [4, 5].forEach((line) => assert.ok(namesAll(text, line), `${text} ${line}`)),
    );
  });

  it("keeps a list mark after many spaces from closing a bracket", () => {
    [21, 22, 23].forEach((count) =>
      ["1", "12"].forEach((mark) => {
        const padding = " ".repeat(count);
        const text = `第1条 甲。/第2条 乙。/第3条 丙。/第4条 第1条の者（次の事項${padding}${mark}）やむを得ない事由がある者。/２ 第2条の者。）は同条に従う。`;
        assert.ok(names(text, 4, 0), `${count} ${mark}`);
      }),
    );
  });
});
