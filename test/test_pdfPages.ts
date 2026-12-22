import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { joinWrappedLines, mergePdfPages } from "../src/core/pdfText.js";
import { createRandom, seedFromEnv } from "./helpers.js";

// How the PDF library (unpdf) merges pages when asked to, copied as it is: with no line taken as a
// page number, mergePdfPages must give the same text (joining wrapped lines is a later step).
const libraryMerge = (texts: readonly string[]): string =>
  texts
    .join("\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n");

const LINE_PARTS = [
  "第1条 出張する場合は、事前に申請する。",
  "承認は、申請された出張に対してだけ行う",
  "",
  " ",
  "\u3000",
  "  前後に空白  ",
  "一 荷物の欠陥",
  "２ 前項の規定は、適用しない。",
  "（目的）",
  "Page break text\t",
  "第2条\u3000旅費は支給する。",
];

const randomPage = (random: () => number): string =>
  Array.from(
    { length: Math.floor(random() * 6) },
    () => LINE_PARTS[Math.floor(random() * LINE_PARTS.length)],
  ).join(random() < 0.5 ? "\n" : "\n\n");

const GENERATED_PAGE_SETS = 3000;

describe("mergePdfPages", () => {
  it("merges pages without page numbers exactly as the PDF library does", () => {
    const seed = seedFromEnv();
    const random = createRandom(seed);
    Array.from({ length: GENERATED_PAGE_SETS }, () =>
      Array.from({ length: 1 + Math.floor(random() * 4) }, () => randomPage(random)),
    ).forEach((pages) =>
      assert.equal(
        mergePdfPages(pages),
        libraryMerge(pages),
        `seed ${seed}: ${JSON.stringify(pages)}`,
      ),
    );
  });
});

describe("mergePdfPages, deciding which edge numbers are page numbers", () => {
  it("drops page numbers that count up with the pages at the same edge", () => {
    assert.equal(
      mergePdfPages(["本文の一行目\n1", "本文の二行目\n- 2 -"]),
      "本文の一行目\n本文の二行目",
    );
    assert.equal(mergePdfPages(["\n １ \n本文", "２ページ\n本文\n"]), "\n本文\n本文\n");
    assert.equal(
      mergePdfPages(["表紙", "本文\nPage 2 / 3", "本文\nPage 3 / 3"]),
      "表紙\n本文\n本文",
    );
    const front = Array.from({ length: 12 }, () => "表紙");
    const body = Array.from({ length: 13 }, (_, index) => `本文\n${index + 1}`);
    assert.equal(
      mergePdfPages([...front, ...body]),
      [...front, ...body.map(() => "本文")].join("\n"),
    );
  });

  it("keeps a number at the edge that no other page backs up as a page number", () => {
    const amount = (value: string): string =>
      mergePdfPages([`第1条 支払う金額の上限は次のとおりとする。\n${value}`]);
    assert.notEqual(amount("10000"), amount("20000"));
    assert.equal(mergePdfPages(["上限\n10000", "下限\n500"]), "上限\n10000\n下限\n500");
    assert.equal(mergePdfPages(["1\n本文", "本文\n2"]), "1\n本文\n本文\n2");
  });

  it("keeps numbers that count up but cannot be page numbers", () => {
    const shares = (first: string): string =>
      mergePdfPages([`第1条 負担割合\n${first}`, "第2条 負担割合\n2/3"]);
    assert.notEqual(shares("1/2"), shares("1/4"));
    assert.match(shares("1/2"), /1\/2/);
    const amounts = ["第1条 年間の上限額（円）\n10000", "第2条 特例の上限額（円）\n10001"];
    assert.equal(mergePdfPages(amounts), amounts.join("\n"));
    assert.equal(mergePdfPages(["2024\n本文", "2025\n本文"]), "2024\n本文\n2025\n本文");
    assert.equal(mergePdfPages(["上\n3/2", "下\n4/2"]), "上\n3/2\n下\n4/2");
    const id = "10000000000000000";
    assert.equal(mergePdfPages([`本文\n${id}`, `本文\n${id}`]), `本文\n${id}\n本文\n${id}`);
  });

  it("needs page numbers on at least half of the pages", () => {
    assert.equal(mergePdfPages(["本文\n1", "本文", "本文\n3"]), "本文\n本文\n本文");
    const pages = ["本文\n1", "本文\n2", "本文", "本文", "本文"];
    assert.equal(mergePdfPages(pages), pages.join("\n"));
  });

  it("keeps a bare number that is not at the edge of a page, and a page with only text", () => {
    assert.equal(mergePdfPages(["上\n8\n下", "上\n9\n下"]), "上\n8\n下\n上\n9\n下");
    assert.equal(mergePdfPages(["8 人以上"]), "8 人以上");
  });

  it("lets a sentence that crosses a page join again once the page number is gone", () => {
    // From 標準引越運送約款 (国土交通省告示): the end of page 7 and the start of page 8.
    const pages = [
      "7\n第二十二条 当店は、荷物の受取（荷造りを含む。）から引渡しまでの間にその荷物その他のものが滅失し若しくは損傷し、若しくは",
      "8\nその滅失若しくは損傷の原因が生じ、又は荷物が遅延したときは、これによって生じた損害を賠償する責任を負います。",
    ];
    const lines = joinWrappedLines(mergePdfPages(pages)).split("\n");
    assert.equal(lines.length, 1);
    assert.match(lines[0], /若しくはその滅失/);
    assert.doesNotMatch(lines[0], /[78]/);
  });
});

describe("joinWrappedLines with the numbers of a law", () => {
  const long = "三 ストライキ若しくはサボタージュ、社会的騒擾その他の事変又は強盗";

  it("starts a new line at an item numbered with a kanji numeral and a space", () => {
    ["四 不可抗力による火災", "十二\u3000その他の事由", "百一 その他", "千一\u3000その他"].forEach(
      (next) => assert.deepEqual(joinWrappedLines(`${long}\n${next}`).split("\n"), [long, next]),
    );
  });

  it("starts a new line at a paragraph numbered with a full-width digit and a space", () => {
    const next = "２ 前項の規定は、当店がその損害を知って荷物を引き渡した場合には、適用しません。";
    assert.deepEqual(joinWrappedLines(`${long}\n${next}`).split("\n"), [long, next]);
    const labels = splitArticles(joinWrappedLines(`第1条 ${long}\n${next}`)).map((a) => a.label);
    assert.equal(labels.length, 2);
  });

  it("starts a new line at a paragraph numbered with several full-width digits", () => {
    const next = "１２ 前項の規定は適用しません。";
    assert.deepEqual(joinWrappedLines(`${long}\n${next}`).split("\n"), [long, next]);
  });

  it("still joins a wrapped line that only begins with a number or a kanji numeral", () => {
    ["三者への引渡し", "10 人以上の場合", "一つの荷物"].forEach((next) =>
      assert.equal(joinWrappedLines(`${long}\n${next}`), `${long}${next}`),
    );
  });
});
