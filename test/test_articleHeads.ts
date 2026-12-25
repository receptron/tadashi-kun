import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { articleStructure } from "../src/core/articleHeads.js";
import { carryOver, type Carried, type SavedWork } from "../src/core/carryOver.js";
import { lineDependencies, type Span } from "../src/core/lineDependencies.js";
import { unprovenBreaks } from "../src/core/lineBreaks.js";
import { lineMarks } from "../src/core/lineMarks.js";
import { lit } from "./helpers.js";
import { savedFor } from "./savedWork.js";

const dependenciesOf = (text: string): Span[][] => lineDependencies(splitArticles(text));
const line = (index: number): Span => ({ from: index, to: index });
const span = (from: number, to: number): Span => ({ from, to });
const headsOf = (text: string): string[] =>
  articleStructure(splitArticles(text)).heads.map(
    (head) => `${head.label}${head.plain ? "" : "?"}`,
  );

describe("article heads", () => {
  it("reads a branch article (第1条の2) both as an article and as words after 第1条", () => {
    // 第1条の2 要件 may be 第1条の2つの要件, so where 第1条 ends is not known and 前条 names every line.
    const text = "第1条 申請する。\n第1条の2 届け出る。\n第2条 前条に従う。";
    assert.deepEqual(headsOf(text), ["第1条", "第1条の2?", "第2条"]);
    assert.deepEqual(dependenciesOf(text)[1], [span(0, 1), line(1)]);
    assert.deepEqual(dependenciesOf(text)[2], [span(0, 2)]);
  });

  it("rereads every line after a change beside a branch article that 前条 may reach", () => {
    // Deliberately coarse: 前条 there names every line, so one change spreads to all of them.
    const before =
      "第1条 申請する。\n第1条の2 届け出る。\n第2条 前条の規定にかかわらず、私用には支給しない。\n第3条 精算する。\n第4条 報告する。\n第5条 保存する。";
    const result = carryOver(
      savedFor(before),
      splitArticles(before.replace("精算する", "清算する")),
    );
    assert.deepEqual(result.ok ? null : result.reason, "確かめ直す行が全部の行になったため");
  });

  it("names every line from references in a text whose numbers start again after 附則", () => {
    // A number written twice may be a mention that moved the articles after it, so nothing is narrowed.
    const text =
      "第1条 申請する。\n第2条 第1条に従う。\n附則\n第1条 施行する。\n第2条 前条の日から適用する。";
    const everything = { from: 0, to: 4 };
    assert.deepEqual(dependenciesOf(text)[4], [everything]);
    assert.deepEqual(dependenciesOf(text)[1], [everything]);
  });

  it("follows the written order when a number is skipped", () => {
    assert.deepEqual(dependenciesOf("第1条 申請する。\n第3条 前条に従う。")[1], [line(0)]);
  });

  it("does not let an article run past 附則", () => {
    const text = "第1条 申請する。\n附則\nこの規程は公布の日から施行する。\n第2条 第1条に従う。";
    assert.deepEqual(dependenciesOf(text)[3], [line(0)]);
  });

  it("reads a title line before a head as the end of the article before it", () => {
    const text = "（目的）\n第1条 申請する。\n（定義）\n第2条 前条に従う。";
    assert.deepEqual(headsOf(text), ["第1条", "第2条"]);
    assert.deepEqual(dependenciesOf(text)[3], [span(1, 2)]);
  });
});

describe("a head that may be a wrapped line", () => {
  it("reads 「第1条の3日以内」 after a line ending in 、 both as a head and as a mention", () => {
    const text = "第1条 災害時には、\n第1条の3日以内に届け出る。\n第2条 精算する。";
    assert.deepEqual(headsOf(text), ["第1条", "第1条の3?", "第2条"]);
    // The line before runs on, so where any article ends is not proved: it names every line.
    assert.deepEqual(dependenciesOf(text)[1], [span(0, 2)]);
  });

  it("doubts a head whose words follow a mention, or whose line before stops mid-sentence", () => {
    ["第1条 申請する。\n第2条に定める手続による。", "第1条 申請は\n第2条 届け出る。"].forEach(
      (text) => assert.deepEqual(headsOf(text), ["第1条", "第2条?"], text),
    );
    ["第1条 申請する。\n第2条 第1条に従う。", "第1条 申請する。\n第2条 Aなら許す。"].forEach(
      (text) => assert.deepEqual(headsOf(text), ["第1条", "第2条"], text),
    );
  });

  it("reads 前項 and 第N項 after a line that runs on as naming every line", () => {
    const text = "第1条 申請は\n第2条 届け出る。\n２ 前項の者は届け出る。\n第3条 精算する。";
    assert.deepEqual(headsOf(text), ["第1条", "第2条?", "第3条"]);
    assert.deepEqual(dependenciesOf(text)[2], [span(0, 3)]);
    const own =
      "第1条 申請は\n第2条 第2項に違反した者は退会とする。\n２ 届け出る。\n第3条 精算する。";
    assert.deepEqual(dependenciesOf(own)[1], [span(0, 3)]);
  });

  it("lets 前条・次項 in a section with a doubtful head name any line", () => {
    const text = "第1条 災害時には、\n第2条の規定による。\n第3条 前条に従う。";
    assert.deepEqual(dependenciesOf(text)[2], [span(0, 2)]);
  });
});

describe("reference words", () => {
  it("reads 前二条 and 前各条 as the articles before", () => {
    const text = "第1条 申請する。\n第2条 届け出る。\n第3条 前二条の規定にかかわらず精算する。";
    assert.deepEqual(dependenciesOf(text)[2], [line(1), line(0)]);
    assert.deepEqual(dependenciesOf(text.replace("前二条", "前各条"))[2], [line(1), line(0)]);
  });

  it("reads 前項 as everything before it in the article, items included", () => {
    const text = "第1条 次に掲げる者に支給する。\n① 社員\n② 役員\n２ 前項の者には届出を求める。";
    assert.deepEqual(dependenciesOf(text)[3], [span(0, 2)]);
  });

  it("reads 同条 as what the sentence named before it, or else as any line", () => {
    const named = "第1条 申請する。\n第2条 精算する。\n第3条 第1条及び同条の規定に従う。";
    assert.deepEqual(dependenciesOf(named)[2], [line(1), line(0)]);
    const unnamed = "第1条 申請する。\n第2条 同条の規定に従う。";
    assert.deepEqual(dependenciesOf(unnamed)[1], [span(0, 1)]);
  });

  it("lets words no rule reads (各号, 5条) name any line", () => {
    ["第1条 申請する。\n第2条 社員は各号に掲げる。", "第1条 申請する。\n第2条 5条に従う。"].forEach(
      (text) => assert.deepEqual(dependenciesOf(text)[1], [span(0, 1)], text),
    );
  });

  it("reads 第1項 inside a mention as part of it, and 当該各号 as the line's own article", () => {
    const text =
      "第1条 申請する。\n第2条 第1条第1項に従う。\n第3条 次の各号のときは当該各号の者に払う。";
    assert.deepEqual(dependenciesOf(text)[1], [line(0)]);
    assert.deepEqual(dependenciesOf(text)[2], [line(2)]);
  });

  it("lets the lines a line break cuts a reference word across name any line", () => {
    const text = "第1条 申請する。\n第2条 これは前\n条に従う。";
    assert.deepEqual(unprovenBreaks(splitArticles(text)), [1]);
    [1, 2].forEach((at) => assert.deepEqual(dependenciesOf(text)[at], [span(0, 2)]));
  });
});

const CORPUS = ["examples", path.join("eval", "cases")].flatMap((dir) =>
  readdirSync(dir)
    // An examples file (出張規程.例.txt) lists cases, not a regulation.
    .filter((file) => file.endsWith(".txt") && !file.endsWith(".例.txt"))
    .map((file) => path.join(dir, file)),
);

describe("the bundled documents", () => {
  it("are read without a doubtful head, a cut word, or a line that names every line", () => {
    CORPUS.forEach((file) => {
      const articles = splitArticles(readFileSync(file, "utf8"));
      assert.deepEqual(
        headsOf(readFileSync(file, "utf8")).filter((head) => head.endsWith("?")),
        [],
        file,
      );
      assert.deepEqual(unprovenBreaks(articles), [], file);
      const all = (each: Span): boolean => each.from === 0 && each.to === articles.length - 1;
      assert.ok(!lineDependencies(articles).some((spans) => spans.some(all)), file);
    });
  });
});

const carriedOrFail = (work: SavedWork, text: string): Carried => {
  const result = carryOver(work, splitArticles(text));
  if (!result.ok) return assert.fail(result.reason);
  return result.carried;
};

// What a recheck saves: the kept work, a fresh rule for each line read again, and today's lines.
const savedAfter = (carried: Carried, text: string): SavedWork => {
  const fresh = carried.redo.map((article, index) => ({
    id: `again${index + 1}`,
    article: article.label,
    source: `${article.label} ${article.text}`,
    when: [],
    then: { kind: "all" as const, literals: [lit(`R${index + 1}`)] },
  }));
  const predicates = fresh.map((__, index) => ({ id: `R${index + 1}`, label: `再${index + 1}` }));
  const { formalization } = carried;
  return {
    lines: lineMarks(splitArticles(text)),
    answers: carried.answers,
    formalization: {
      ...formalization,
      predicates: [...formalization.predicates, ...predicates],
      rules: [...formalization.rules, ...fresh],
    },
  };
};

describe("two changes in a row, the second starting from what the first saved", () => {
  it("rereads both articles 前条 named again when the words go", () => {
    const before =
      "第1条 申請する。\n第2条 前条の規定にかかわらず、私用には支給しない。\n第3条 精算する。\n第4条 報告する。\n第5条 保存する。";
    const first = before.replace("精算する", "清算する");
    const carried = carriedOrFail(savedFor(before), first);
    assert.deepEqual(
      carried.redo.map((article) => article.label),
      ["第3条"],
    );
    const second = first.replace("前条の規定にかかわらず、", "");
    const again = carriedOrFail(savedAfter(carried, first), second);
    assert.deepEqual(
      again.redo.map((article) => article.label),
      ["第1条", "第2条"],
    );
  });
});
