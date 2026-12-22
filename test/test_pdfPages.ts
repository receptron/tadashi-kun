import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { joinWrappedLines, mergePdfPages, withPageNumberNote } from "../src/core/pdfText.js";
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
      assert.deepEqual(
        mergePdfPages(pages),
        { text: libraryMerge(pages), pageNumbers: [] },
        `seed ${seed}: ${JSON.stringify(pages)}`,
      ),
    );
  });
});

const merged = (pages: readonly string[]): string => mergePdfPages(pages).text;
const taken = (pages: readonly string[]): string[] =>
  mergePdfPages(pages).pageNumbers.map((line) => line.text);
// What the reader makes of the pages: page numbers out of the way, and kept as the last line.
const read = (pages: readonly string[]): string => {
  const result = mergePdfPages(pages);
  return withPageNumberNote(joinWrappedLines(result.text), result.pageNumbers);
};

describe("mergePdfPages, deciding which edge numbers are page numbers", () => {
  it("takes out page numbers that count up with the pages at the same edge", () => {
    assert.deepEqual(mergePdfPages(["本文の一行目\n1", "本文の二行目\n- 2 -"]), {
      text: "本文の一行目\n本文の二行目",
      pageNumbers: [
        { page: 1, edge: "bottom", text: "1" },
        { page: 2, edge: "bottom", text: "- 2 -" },
      ],
    });
    assert.equal(merged(["\n １ \n本文", "２ページ\n本文\n"]), "\n本文\n本文\n");
    assert.equal(merged(["表紙", "本文\nPage 2 / 3", "本文\nPage 3 / 3"]), "表紙\n本文\n本文");
    const front = Array.from({ length: 12 }, () => "表紙");
    const body = Array.from({ length: 13 }, (_, index) => `本文\n${index + 1}`);
    assert.equal(merged([...front, ...body]), [...front, ...body.map(() => "本文")].join("\n"));
    assert.deepEqual(taken(["a\n1", "b\n2", "c", "d"]), ["1", "2"]);
    assert.deepEqual(taken(["a\n11", "b\n12"]), ["11", "12"]);
  });

  it("leaves numbers that do not fit a page number where they are", () => {
    assert.deepEqual(taken(["第1条 支払う金額の上限は次のとおりとする。\n10000"]), []);
    assert.deepEqual(taken(["上限\n10000", "下限\n500"]), []);
    assert.deepEqual(taken(["1\n本文", "本文\n2"]), []);
    assert.deepEqual(taken(["a\n1", "b\n3"]), []);
    assert.deepEqual(taken(["a\n12", "b\n13"]), []);
    assert.deepEqual(
      taken(["第1条 年間の上限額（円）\n10000", "第2条 特例の上限額（円）\n10001"]),
      [],
    );
    assert.deepEqual(taken(["2024\n本文", "2025\n本文"]), []);
    assert.deepEqual(taken(["上\n3/2", "下\n4/2"]), []);
    assert.deepEqual(taken(["上\n1/2", "下\n2/3"]), []);
    assert.deepEqual(taken(["a\n10/2", "b\n11/2"]), []);
    assert.deepEqual(taken(["上\n1/9007199254740992", "下\n2/9007199254740993"]), []);
    const id = "10000000000000000";
    assert.deepEqual(taken([`本文\n${id}`, `本文\n${id}`]), []);
    assert.deepEqual(taken(["本文\n1", "本文\n2", "本文", "本文", "本文"]), []);
    assert.deepEqual(taken(["上\n8\n下", "上\n9\n下"]), []);
  });
});

describe("mergePdfPages, how it keeps the page numbers it takes", () => {
  it("takes neither of two series that both count up at one edge", () => {
    assert.deepEqual(taken(["a\n1/2", "b\n2/2", "c\n3/4", "d\n4/4"]), []);
    assert.deepEqual(
      taken(["a\nPage 1 / 4", "b\nPage 2 / 4", "c\nPage 3 / 9", "d\nPage 4 / 9"]),
      [],
    );
  });

  it("keeps the page numbers as they were written, once per line", () => {
    assert.deepEqual(taken(["本文\n- １ -", "本文\nPage 2", "本文\n03ページ"]), [
      "- １ -",
      "Page 2",
      "03ページ",
    ]);
    assert.deepEqual(taken(["a\n1/2", "b\n2/2"]), ["1/2", "2/2"]);
    assert.deepEqual(taken(["1", "2"]), ["1", "2"]);
    assert.deepEqual(taken(["a\n９/０１０", "b\n10/１０"]), ["９/０１０", "10/１０"]);
    assert.deepEqual(mergePdfPages(["1\na\n1", "2\nb\n2"]), {
      text: "a\nb",
      pageNumbers: [
        { page: 1, edge: "top", text: "1" },
        { page: 1, edge: "bottom", text: "1" },
        { page: 2, edge: "top", text: "2" },
        { page: 2, edge: "bottom", text: "2" },
      ],
    });
  });

  it("needs page numbers on at least half of the pages, not on every page", () => {
    assert.deepEqual(taken(["本文\n1", "本文", "本文\n3"]), ["1", "3"]);
  });

  it("lets a sentence that crosses a page join again, and keeps the page numbers as the last line", () => {
    // From 標準引越運送約款 (国土交通省告示): the end of page 7 and the start of page 8.
    const pages = [
      "7\n第二十二条 当店は、荷物の受取（荷造りを含む。）から引渡しまでの間にその荷物その他のものが滅失し若しくは損傷し、若しくは",
      "8\nその滅失若しくは損傷の原因が生じ、又は荷物が遅延したときは、これによって生じた損害を賠償する責任を負います。",
    ];
    const lines = read(pages).split("\n");
    assert.equal(lines.length, 2);
    assert.match(lines[0], /若しくはその滅失/);
    assert.doesNotMatch(lines[0], /[78]/);
    assert.equal(lines[1], "（ページ番号として読んだ行: 1ページ目の上「7」、2ページ目の上「8」）");
  });
});

const GENERATED_NUMBERED_SETS = 2000;
const EDGE_VALUES = [
  "1",
  "2",
  "3",
  "- 4 -",
  "１",
  "02",
  "1/3",
  "2/3",
  "10000",
  "Page 2 / 3",
  "4ページ",
  "",
  "本文",
];

const nonSpace = (text: string): string => [...text.replace(/\s/g, "")].sort().join("");

describe("reading PDF pages with numbers at their edges", () => {
  it("keeps every character, either in the text or among the page numbers", () => {
    const seed = seedFromEnv();
    const random = createRandom(seed);
    const pick = (): string => EDGE_VALUES[Math.floor(random() * EDGE_VALUES.length)];
    Array.from({ length: GENERATED_NUMBERED_SETS }, () =>
      Array.from({ length: 1 + Math.floor(random() * 5) }, () =>
        [pick(), random() < 0.5 ? "第1条 上限" : "", pick()].join("\n"),
      ),
    ).forEach((pages) => {
      const result = mergePdfPages(pages);
      const kept = [result.text, ...result.pageNumbers.map((line) => line.text)].join("");
      assert.equal(
        nonSpace(kept),
        nonSpace(pages.join("")),
        `seed ${seed}: ${JSON.stringify(pages)}`,
      );
    });
  });

  it("reads a different text when a page number is deleted or moves to another page", () => {
    assert.notEqual(read(["1\n第1条 上限\n1", "2\n2"]), read(["1\n第1条 上限\n1", "2"]));
    assert.notEqual(
      read(["第1条 上限\n1", "第2条 上限\n2", "第3条 上限"]),
      read(["第1条 上限", "第2条 上限\n1", "第3条 上限\n2"]),
    );
  });

  it("reads a different text when one small amount taken for a page number changes", () => {
    const pages = (first: string): string[] => [
      `第1条 上限（人）\n${first}`,
      "第2条 上限（人）\n2",
    ];
    assert.notEqual(read(pages("1")), read(pages("2")));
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
    ["三者への引渡し", "10 人以上の場合", "１０人以上の場合", "一つの荷物"].forEach((next) =>
      assert.equal(joinWrappedLines(`${long}\n${next}`), `${long}${next}`),
    );
  });
});
