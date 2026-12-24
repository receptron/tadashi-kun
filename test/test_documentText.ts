import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { binaryKind } from "../src/core/binarySignature.js";
import { decodeText } from "../src/core/decodeText.js";
import { chooseFormat } from "../src/core/documentFormat.js";
import { htmlToText } from "../src/core/htmlText.js";
import { markdownToText } from "../src/core/markdownText.js";
import { HIDDEN_STYLE_MESSAGE } from "../src/core/wordHidden.js";
import { joinWrappedLines, scannedPageNumbers, scannedPagesMessage } from "../src/core/pdfText.js";
import {
  MAX_DOCUMENT_BYTES,
  readDocumentText,
  UnreadableDocument,
} from "../src/node/readDocument.js";
import { examplePath, fixturePath } from "./helpers.js";
import { STYLED_SCRIPT_MESSAGE } from "../src/core/wordStyles.js";

// The whole message, so a sentence dropped from it is noticed.
const carries =
  (message: string) =>
  (error: unknown): boolean =>
    error instanceof Error && error.message.includes(message);

// Large enough that a quadratic pass takes visibly long, small enough to stay quick otherwise.
const LONG_RUN = 20000;
const QUICK_MS = 1000;

const labels = (text: string): string[] => splitArticles(text).map((article) => article.label);

describe("markdownToText", () => {
  it("drops headings, bullets, emphasis, links, images and code marks", () => {
    const markdown = [
      "# 出張規程 #",
      "## 第1条 **事前に** [申請](https://example.com) する。",
      "- 第2条 `承認` は _申請_ に対してだけ行う。",
      "> 第3条 ![図](a.png)日帰りは ~~除く~~。",
    ].join("\n");
    assert.equal(
      markdownToText(markdown),
      [
        "出張規程",
        "第1条 事前に 申請 する。",
        "第2条 承認 は 申請 に対してだけ行う。",
        "第3条 日帰りは 除く。",
      ].join("\n"),
    );
  });

  it("keeps table cells, and drops dividers, rules and fences", () => {
    const markdown = ["| 区分 | 金額 |", "| --- | :---: |", "---", "```", "第1条 本文", "```"].join(
      "\n",
    );
    assert.equal(markdownToText(markdown), ["区分 | 金額", "第1条 本文"].join("\n"));
  });

  it("leaves plain text and odd input alone", () => {
    assert.equal(markdownToText(""), "");
    assert.equal(markdownToText("第1条 社員は 2*3 を計算する。"), "第1条 社員は 2*3 を計算する。");
    assert.equal(markdownToText("**閉じていない強調"), "**閉じていない強調");
  });
});

describe("markdownToText keeps what is not markup", () => {
  it("leaves names, closing marks outside headings, escapes and fenced text as written", () => {
    assert.equal(markdownToText("USER_ID_A と snake_case_name"), "USER_ID_A と snake_case_name");
    assert.equal(markdownToText("第1条 #"), "第1条 #");
    assert.equal(markdownToText("## 第1条 目的 ##"), "第1条 目的");
    assert.equal(markdownToText("[X](https://a/b_(c)) を見る"), "X を見る");
    assert.equal(
      markdownToText(String.raw`\*強調ではない\* と \_これも\_`),
      "*強調ではない* と _これも_",
    );
    assert.equal(
      markdownToText(["```", "---", "**そのまま**", "```"].join("\n")),
      "---\n**そのまま**",
    );
  });

  it("finishes quickly on long runs of spaces and marks", () => {
    const started = performance.now();
    markdownToText(
      `${" ".repeat(LONG_RUN)}x\n${"- ".repeat(LONG_RUN)}x\n#${" ".repeat(LONG_RUN)}x`,
    );
    assert.ok(performance.now() - started < QUICK_MS);
  });
});

describe("htmlToText", () => {
  it("puts each block on its own line and skips what a reader never sees", () => {
    const html = [
      "<html><head><title>題</title><style>p{}</style></head><body>",
      "<h1>出張規程</h1><p>第1条 出張する場合は、<b>事前に</b>申請する。</p>",
      "<ul><li>第2条 承認は&amp;申請に</li><li>第3条 日帰り<br>は除く</li></ul>",
      "<table><tr><th>区分</th><td>金額</td></tr></table><script>alert(1)</script>",
      "</body></html>",
    ].join("");
    assert.equal(
      htmlToText(html),
      [
        "出張規程",
        "第1条 出張する場合は、事前に申請する。",
        "第2条 承認は&申請に",
        "第3条 日帰り",
        "は除く",
        "区分 | 金額",
      ].join("\n"),
    );
  });

  it("copes with empty, unclosed and tag-only input", () => {
    assert.equal(htmlToText(""), "");
    assert.equal(htmlToText("<p>第1条 閉じていない"), "第1条 閉じていない");
    assert.equal(htmlToText("<div><br></div>"), "");
    assert.equal(htmlToText("<script>第1条"), "");
  });
});

describe("htmlToText keeps a block on one line however the source is laid out", () => {
  it("ignores line breaks inside text, and keeps a table row together", () => {
    assert.equal(htmlToText("<p>第1条 条件\n  結果</p>"), "第1条 条件 結果");
    const row = "<table>\n<tr>\n  <td><p>第1条</p></td>\n  <td><p>本文</p></td>\n</tr>\n</table>";
    assert.equal(htmlToText(row), "第1条 | 本文");
    assert.equal(htmlToText("<pre>一行目\n二行目</pre>"), "一行目\n二行目");
  });

  it("shows the content of a page that never closes <head>, and hides templates", () => {
    assert.equal(htmlToText("<head><title>T</title><p>第1条 本文"), "第1条 本文");
    assert.equal(htmlToText("A<template><div>X</div></template>B"), "AB");
  });
});

describe("markdownToText keeps code and private-use characters as written", () => {
  it("keeps inline code and fenced text, even with marks inside", () => {
    assert.equal(markdownToText("`[X](Y)` と `[X](Z)`"), "[X](Y) と [X](Z)");
    assert.equal(markdownToText(["~~~", "```", "**raw**", "~~~"].join("\n")), "```\n**raw**");
    assert.equal(markdownToText(["````", "```", "a", "````"].join("\n")), "```\na");
  });

  it("leaves private-use characters alone, and removes each short emphasis", () => {
    const custom = "第1条 \ue00a第2条";
    assert.equal(markdownToText(custom), custom);
    assert.equal(
      markdownToText("**可** と **否**、_可_ と _否_、~~可~~ と ~~否~~"),
      "可 と 否、可 と 否、可 と 否",
    );
  });

  it("finishes quickly on shapes that make a backtracking parser slow", () => {
    const started = performance.now();
    markdownToText(`# a${" ".repeat(LONG_RUN)}b`);
    markdownToText("[".repeat(LONG_RUN));
    markdownToText("![".repeat(LONG_RUN));
    markdownToText("_x ".repeat(LONG_RUN));
    assert.ok(performance.now() - started < QUICK_MS);
  });
});

describe("markdownToText on the markup a rule may carry", () => {
  it("keeps raw HTML as text, drops ordered-list numbers, and keeps each line", () => {
    assert.equal(markdownToText("第1条 <b>申請</b>する。"), "第1条 <b>申請</b>する。");
    assert.equal(
      markdownToText("1. 第1条 申請する。\n2. 第2条 承認する。"),
      "第1条 申請する。\n第2条 承認する。",
    );
    assert.equal(
      markdownToText("第1条 申請する。\n第2条 承認する。"),
      "第1条 申請する。\n第2条 承認する。",
    );
  });

  it("collapses runs of spaces inside code, as everywhere else", () => {
    assert.equal(markdownToText("`a  b`"), "a b");
    assert.equal(markdownToText("```\na \t b\n```"), "a b");
  });
});

describe("htmlToText on hidden subtrees and ruby", () => {
  it("reads a rule with a hidden part as if that part were deleted", () => {
    assert.equal(htmlToText("第1条 申請<div hidden>旧</div>不要"), "第1条 申請不要");
    assert.equal(
      htmlToText('<div>第1条 申請<div aria-hidden="true">旧</div>不要</div>'),
      "第1条 申請不要",
    );
    const cell = "<table><tr><td>第1条 申請<div hidden>旧</div>不要</td></tr></table>";
    assert.equal(htmlToText(cell), "第1条 申請不要");
  });

  it("puts each disclosure summary and body on its own line", () => {
    const html = "<details><summary>第1条 A</summary>第2条 B</details><details>第3条 C</details>";
    assert.deepEqual(htmlToText(html).split("\n"), ["第1条 A", "第2条 B", "第3条 C"]);
  });

  it("leaves out ruby readings", () => {
    const annotated =
      "<ruby>第<rt>だい</rt></ruby>1条 <ruby>出張<rp>(</rp><rt>しゅっちょう</rt><rp>)</rp></ruby>を禁ずる";
    assert.equal(htmlToText(annotated), "第1条 出張を禁ずる");
  });
});

describe("htmlToText finds the body and skips hidden parts", () => {
  it("reads the first rule of a page that omits </head> and <body>", () => {
    const page = (first: string): string =>
      `<html><head><title>T</title><span>第1条 ${first}</span><p>第2条 B`;
    assert.equal(htmlToText(page("A")), "第1条 A\n第2条 B");
    assert.notEqual(htmlToText(page("A")), htmlToText(page("C")));
    assert.equal(htmlToText("<head><title>T</title>第1条 A<p>第2条 B"), "第1条 A\n第2条 B");
  });

  it("leaves out elements marked hidden, and keeps their visible siblings", () => {
    assert.equal(htmlToText("<p>A</p><div hidden><p>B</p></div><p>C</p>"), "A\nC");
    assert.equal(htmlToText('<p>A</p><p aria-hidden="true">B</p>'), "A");
  });

  it("puts a second paragraph inside one table cell on a line of its own", () => {
    const cell = "<table><tr><td><p>第1条 A</p><p>第2条 B</p></td></tr></table>";
    assert.deepEqual(htmlToText(cell).split("\n"), ["第1条 A", "第2条 B"]);
  });

  it("can read <br> as a space, as Word uses it inside a paragraph", () => {
    assert.equal(htmlToText("<p>第1条 A<br />B</p>", { lineBreak: "space" }), "第1条 A B");
    assert.equal(htmlToText("<p>第1条 A<br />B</p>"), "第1条 A\nB");
  });
});

describe("joinWrappedLines", () => {
  const wrapped = [
    "旅費規程",
    "第 1 条 この規程は、社員が会社の業務のために出張する場合に支給する旅費について、",
    "その種類と金額を定める。",
    "第 2 条 日帰りの出張は申請を要しない。",
  ].join("\n");

  it("rejoins a sentence broken at the margin and keeps short lines and new articles apart", () => {
    assert.deepEqual(joinWrappedLines(wrapped).split("\n"), [
      "旅費規程",
      "第 1 条 この規程は、社員が会社の業務のために出張する場合に支給する旅費について、その種類と金額を定める。",
      "第 2 条 日帰りの出張は申請を要しない。",
    ]);
  });

  it("does not join a line that ends a sentence, or one that starts a numbered item", () => {
    const text = [
      "あいうえおかきくけこ。",
      "さしすせそ",
      "あいうえおかきくけこ",
      "(1) 一つ目",
    ].join("\n");
    assert.deepEqual(joinWrappedLines(text).split("\n"), [
      "あいうえおかきくけこ。",
      "さしすせそ",
      "あいうえおかきくけこ",
      "(1) 一つ目",
    ]);
  });

  it("handles empty and blank input", () => {
    assert.equal(joinWrappedLines(""), "");
    assert.equal(joinWrappedLines(" \n\n "), "");
  });
});

describe("joinWrappedLines looks only at the line just above", () => {
  it("does not let a joined sentence pull in the short lines after it", () => {
    assert.deepEqual(joinWrappedLines("あいうえおかきくけこ\n短い\n別件").split("\n"), [
      "あいうえおかきくけこ短い",
      "別件",
    ]);
  });

  it("keeps a space between words of a spaced language", () => {
    assert.equal(joinWrappedLines("You must send\nthe form."), "You must send the form.");
  });

  it("starts a new article even after a long line that ends mid-sentence", () => {
    assert.deepEqual(
      joinWrappedLines("第1条 出張する場合は事前に申請し\n第2条 承認する").split("\n"),
      ["第1条 出張する場合は事前に申請し", "第2条 承認する"],
    );
  });

  it("finishes quickly on many lines", () => {
    const started = performance.now();
    joinWrappedLines(
      Array.from({ length: LONG_RUN }, () => "あいうえおかきくけこさしすせそ").join("\n"),
    );
    assert.ok(performance.now() - started < QUICK_MS);
  });
});

describe("joinWrappedLines at the margin threshold", () => {
  it("joins after a line at 8/10 of the longest, and not after one at 7/10", () => {
    const longest = "あ".repeat(10);
    assert.deepEqual(joinWrappedLines(`${longest}\n${"い".repeat(8)}\nう`).split("\n"), [
      `${longest}${"い".repeat(8)}う`,
    ]);
    assert.deepEqual(joinWrappedLines(`${longest}\n${"い".repeat(7)}\nう`).split("\n"), [
      `${longest}${"い".repeat(7)}`,
      "う",
    ]);
  });
});

describe("scannedPageNumbers", () => {
  it("names pages with pictures and no text, and not blank or text pages", () => {
    const pages = [
      { textLength: 12, imageCount: 0, imageCoverage: 0, text: "" },
      { textLength: 0, imageCount: 1, imageCoverage: 0.1, text: "" },
      { textLength: 0, imageCount: 0, imageCoverage: 0, text: "" },
      { textLength: 300, imageCount: 2, imageCoverage: 1, text: "第1条 出張は申請する。" },
      { textLength: 0, imageCount: 3, imageCoverage: 0.9, text: "" },
      { textLength: 1, imageCount: 1, imageCoverage: 0.7, text: "" },
      { textLength: 4, imageCount: 1, imageCoverage: 0.5, text: "" },
      { textLength: 5, imageCount: 1, imageCoverage: 0.9, text: "第1条 A" },
      { textLength: 2, imageCount: 1, imageCoverage: 0.49, text: "" },
      { textLength: 8, imageCount: 1, imageCoverage: 0.7, text: "Page 2 / 10" },
      { textLength: 6, imageCount: 1, imageCoverage: 0.7, text: "- 12 -" },
      { textLength: 4, imageCount: 1, imageCoverage: 0.7, text: "3ページ" },
      { textLength: 8, imageCount: 1, imageCoverage: 0.3, text: "Page 2 / 10" },
    ];
    assert.deepEqual(scannedPageNumbers(pages), [2, 5, 6, 7, 10, 11, 12]);
    assert.deepEqual(scannedPageNumbers([]), []);
    assert.match(scannedPagesMessage([2, 5]), /^2・5 ページ目.*OCR/);
  });
});

describe("splitArticles with spaced article numbers", () => {
  it("reads 「第 1 条」 as 第1条", () => {
    assert.deepEqual(labels("第 1 条 申請する。\n第　２　条 休む。\n第 3 条の2 届け出る。"), [
      "第1条",
      "第２条",
      "第3条の2",
    ]);
    assert.deepEqual(splitArticles("第 1 条 の 2 本文\n第 1 条の 3 本文\n第1条の4本文"), [
      { label: "第1条の2", text: "本文" },
      { label: "第1条の3", text: "本文" },
      { label: "第1条の4", text: "本文", unspaced: true },
    ]);
    assert.deepEqual(splitArticles("第1条 の一部を適用する。"), [
      { label: "第1条", text: "の一部を適用する。" },
    ]);
  });
});

describe("chooseFormat", () => {
  it("picks a reader by extension, in any case", () => {
    assert.deepEqual(chooseFormat("a.MD"), { ok: true, format: "markdown" });
    assert.deepEqual(chooseFormat("dir.x/a.htm"), { ok: true, format: "html" });
    assert.deepEqual(chooseFormat("a.docx"), { ok: true, format: "docx" });
    assert.deepEqual(chooseFormat("a.pdf"), { ok: true, format: "pdf" });
    assert.deepEqual(chooseFormat("a.txt"), { ok: true, format: "text" });
    assert.deepEqual(chooseFormat("README"), { ok: true, format: "text" });
    assert.deepEqual(chooseFormat("a.markdown"), { ok: true, format: "markdown" });
    assert.deepEqual(chooseFormat("C:\\規程.d\\a.PDF"), { ok: true, format: "pdf" });
  });

  it("refuses formats it cannot read, and says what to save as instead", () => {
    const refused = ["a.doc", "a.docm", "a.rtf", "a.odt", "a.pages", "a.xls", "a.xlsx", "a.xlsm"];
    for (const name of [...refused, "a.ppt", "a.PPTX", "a.pptm"]) {
      const choice = chooseFormat(name);
      assert.equal(choice.ok, false, name);
      if (!choice.ok) assert.match(choice.message, /\.docx/);
    }
  });
});

describe("decodeText", () => {
  it("reads UTF-8 and Shift_JIS, and gives up on bytes that are neither", () => {
    assert.equal(decodeText(new TextEncoder().encode("第1条 申請する。")), "第1条 申請する。");
    const shiftJis = Uint8Array.from([0x91, 0xe6, 0x31, 0x8f, 0xf0]);
    assert.equal(decodeText(shiftJis), "第1条");
    assert.equal(decodeText(Uint8Array.from([0xff, 0xff, 0xff])), null);
    assert.equal(decodeText(new Uint8Array()), "");
    assert.equal(decodeText(Uint8Array.from([0xc2, 0xa5])), "¥", "UTF-8 is tried first");
  });
});

describe("readDocumentText on a PDF with page numbers", () => {
  it("moves the page numbers of a PDF to the last line, joins a sentence across pages, and keeps items apart", async () => {
    const lines = (await readDocumentText(fixturePath("ページ番号と号.pdf"))).split("\n");
    assert.ok(
      lines.includes(
        "第 9 条 会社は、出張の目的地、日数及び交通手段に応じて、別に定める額の旅費を支給し、その精算は出張から戻った日から起算して一週間以内に行うものとし、精算の書類には領収書を添えて提出しなければならない。",
      ),
    );
    assert.deepEqual(lines.slice(-3), [
      "一 私用を兼ねた出張のうち私用の部分に当たる費用で、会社が業務に必要と認めなかったものの全",
      "二 その他",
      "（ページ番号として読んだ行: 1ページ目の下「1」、2ページ目の下「2」）",
    ]);
    assert.ok(lines.every((line) => !/^[0-9]+$/.test(line)));
  });
});

describe("readDocumentText", () => {
  const plainLabels = ["第1条", "第2条", "第3条", "第4条", "第5条"];

  it("splits the same rules into the same articles from every format", async () => {
    const files = [
      examplePath("出張規程.txt"),
      fixturePath("出張規程.docx"),
      fixturePath("出張規程.pdf"),
      fixturePath("出張規程-sjis.txt"),
    ];
    const expected = splitArticles(await readDocumentText(files[0]));
    assert.deepEqual(
      expected.map((article) => article.label),
      plainLabels,
    );
    for (const file of files.slice(1))
      assert.deepEqual(splitArticles(await readDocumentText(file)), expected, file);
  });

  it("reads Japanese text in a font the PDF does not embed", async () => {
    const text = await readDocumentText(fixturePath("埋め込みなし.pdf"));
    assert.deepEqual(labels(text), ["1行目", "第1条", "第2条"]);
    assert.match(text, /事前に申請する/);
  });

  it("keeps a Word paragraph together across a soft break, and splits paragraphs in a cell", async () => {
    const text = await readDocumentText(fixturePath("改行と表.docx"));
    assert.deepEqual(labels(text), ["第1条", "第2条", "第3条", "第4条"]);
    assert.match(text, /出張する場合は、 事前に申請する。/);
  });

  it("rejoins articles that a PDF wrapped across lines", async () => {
    const text = await readDocumentText(fixturePath("旅費規程-折り返し.pdf"));
    assert.deepEqual(labels(text), ["1行目", "第1条", "第2条", "第3条"]);
    assert.match(text, /について、その種類/);
  });

  it("refuses unreadable files with a message for the reader", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "tadashi-read-"));
    try {
      const write = async (name: string, data: Uint8Array | string) => {
        await writeFile(path.join(folder, name), data);
        return path.join(folder, name);
      };
      const cases = [
        await write("old.doc", "x"),
        await write("binary.txt", Uint8Array.from([0xff, 0xff, 0xff])),
        await write("empty.md", "---\n"),
        await write("broken.pdf", "これは PDF ではない"),
        await write("broken.docx", "これは Word ではない"),
      ];
      for (const file of cases)
        await assert.rejects(readDocumentText(file), UnreadableDocument, file);
      assert.equal(await readDocumentText(await write("empty.txt", "")), "");
      const oversized = await write("big.txt", "");
      await truncate(oversized, MAX_DOCUMENT_BYTES + 1);
      await assert.rejects(readDocumentText(oversized), /大きすぎます/);
      await writeFile(oversized, Buffer.alloc(MAX_DOCUMENT_BYTES, "a"));
      assert.equal((await readDocumentText(oversized)).length, MAX_DOCUMENT_BYTES);
      await assert.rejects(readDocumentText(fixturePath("白紙.pdf")), /画像だけの PDF/);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("readDocumentText on Markdown and HTML", () => {
  it("splits Markdown and HTML versions of the rules into the same articles", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "tadashi-read-"));
    try {
      const plain = splitArticles(await readDocumentText(examplePath("出張規程.txt")));
      const lines = plain.map((article) => `${article.label} ${article.text}`);
      const markdown = ["# 出張規程", "", ...lines.map((line) => `- **${line}**`)].join("\n");
      const html = `<html><head><title>規程</title></head><body>${lines.map((line) => `<p>\n  ${line}\n</p>`).join("")}</body></html>`;
      await writeFile(path.join(folder, "r.md"), markdown);
      await writeFile(path.join(folder, "r.html"), html);
      const fromMarkdown = splitArticles(await readDocumentText(path.join(folder, "r.md")));
      assert.deepEqual(fromMarkdown.slice(1), plain);
      assert.deepEqual(splitArticles(await readDocumentText(path.join(folder, "r.html"))), plain);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("readDocumentText limits", () => {
  it("refuses a Word file with parts it would drop, such as ruby", async () => {
    await assert.rejects(readDocumentText(fixturePath("ルビ.docx")), /w:ruby.*保存し直して/);
  });

  it("limits documents to 20 MiB", () => {
    assert.equal(MAX_DOCUMENT_BYTES, 20 * 1024 * 1024);
  });
});

describe("readDocumentText refuses what it would read only in part", () => {
  it("reads a Word file as written, ignoring a style map embedded in it", async () => {
    assert.match(await readDocumentText(fixturePath("埋め込みスタイル.docx")), /出張を禁止する/);
  });

  it("refuses a Word file with a symbol it cannot map", async () => {
    await assert.rejects(readDocumentText(fixturePath("記号.docx")), /w:sym.*保存し直して/);
  });

  it("refuses a PDF with a scanned page, and accepts one with a blank page", async () => {
    await assert.rejects(readDocumentText(fixturePath("表紙と画像.pdf")), /2 ページ目.*OCR/);
    assert.equal(await readDocumentText(fixturePath("表紙と白紙.pdf")), "Travel Policy");
  });
});

describe("htmlToText keeps amounts and separators apart", () => {
  it("marks superscripts and subscripts so 10² is not 102", () => {
    assert.equal(htmlToText("<p>第1条 10<sup>2</sup>円</p>"), "第1条 10^(2)円");
    assert.equal(htmlToText("<p>第1条 H<sub>2</sub>O</p>"), "第1条 H_(2)O");
    assert.notEqual(htmlToText("10<sup>2</sup>0円"), htmlToText("10<sup>20</sup>円"));
    assert.equal(htmlToText("10<sup><span hidden>1</span></sup>20円"), "1020円");
    assert.equal(htmlToText("10<sub></sub>円"), "10円");
    assert.notEqual(htmlToText("<p>第1条 10<sup>2</sup>円</p>"), htmlToText("<p>第1条 102円</p>"));
  });

  it("keeps a space written as an entity in a page without <body>", () => {
    const page = (space: string): string => `<head><title>T</title>第1条 10${space}20円`;
    assert.equal(htmlToText(page("&nbsp;")), "第1条 10 20円");
    assert.equal(htmlToText(page("&#32;")), htmlToText(page(" ")));
  });

  it("starts a new line at fieldsets, legends, forms and search blocks", () => {
    const html =
      "<fieldset><legend>第1条 A</legend>第2条 B</fieldset><fieldset>第3条 C</fieldset>" +
      "<form>第4条 D</form>第5条 E<search>第6条 F</search>";
    assert.deepEqual(labels(htmlToText(html)), [
      "第1条",
      "第2条",
      "第3条",
      "第4条",
      "第5条",
      "第6条",
    ]);
  });

  it("starts a new line at figures and dialogs", () => {
    const html = "第1条 A<figure>第2条 B</figure>第3条 C<dialog open>第4条 D</dialog>";
    assert.deepEqual(labels(htmlToText(html)), ["第1条", "第2条", "第3条", "第4条"]);
  });

  it("collapses full-width spaces in preformatted text as everywhere else", () => {
    assert.equal(htmlToText("<pre>a\u3000\u3000b</pre>"), "a b");
    assert.equal(markdownToText("```\na\u3000\u3000b\n```"), markdownToText("`a\u3000\u3000b`"));
  });

  it("hides noscript, and turns a newline inside a code span into a space", () => {
    assert.equal(htmlToText("<p>A</p><noscript><p>B</p></noscript>"), "A");
    assert.equal(markdownToText("第1条 `a\nb` c"), "第1条 a b c");
  });
});

describe("joinWrappedLines and numbered items", () => {
  it("does not join a numbered item onto a long line", () => {
    const long = "あ".repeat(10);
    assert.deepEqual(joinWrappedLines(`${long}\n1. 項目`).split("\n"), [long, "1. 項目"]);
  });
});

describe("binaryKind", () => {
  it("names PDF, compressed Office and old Office bytes, and binary data", () => {
    assert.equal(binaryKind(new TextEncoder().encode("%PDF-1.4\n")), "PDF");
    assert.match(binaryKind(Uint8Array.from([0x50, 0x4b, 0x03, 0x04])) ?? "", /圧縮/);
    assert.match(binaryKind(Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0])) ?? "", /古い形式/);
    assert.match(binaryKind(Uint8Array.from([0x41, 0x00, 0x42])) ?? "", /文字ではない/);
  });

  it("leaves text, Shift_JIS and empty input alone", () => {
    assert.equal(binaryKind(new TextEncoder().encode("第1条 申請する。")), null);
    assert.equal(binaryKind(Uint8Array.from([0x91, 0xe6, 0x31, 0x8f, 0xf0])), null);
    assert.equal(binaryKind(new Uint8Array()), null);
    assert.equal(binaryKind(new TextEncoder().encode("%PD")), null);
  });
});

describe("readDocumentText on misnamed, hidden and broken-up documents", () => {
  it("refuses a PDF saved under a text name", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "tadashi-read-"));
    try {
      const bytes = await readFile(fixturePath("埋め込みなし.pdf"));
      for (const name of ["r.txt", "r.md"]) {
        await writeFile(path.join(folder, name), bytes);
        await assert.rejects(readDocumentText(path.join(folder, name)), /PDF のファイルのようです/);
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it("refuses a Word file with hidden text", async () => {
    await assert.rejects(readDocumentText(fixturePath("隠し文字.docx")), /隠し文字を消すか/);
  });

  it("separates words across Word page and column breaks, and marks superscripts", async () => {
    const text = await readDocumentText(fixturePath("改ページ.docx"));
    assert.deepEqual(text.split("\n"), ["第1条 10 20 30円", "第2条 10^(2)円"]);
  });

  it("refuses a PDF page that has only a page number over a full-page picture", async () => {
    await assert.rejects(readDocumentText(fixturePath("画像とページ番号.pdf")), /2 ページ目/);
    const labelled = fixturePath("画像と見出し付きページ番号.pdf");
    await assert.rejects(readDocumentText(labelled), /2 ページ目/);
  });

  it("refuses a PDF with a value typed into a form field", async () => {
    await assert.rejects(readDocumentText(fixturePath("入力欄.pdf")), /入力欄（Limit）/);
  });
});

describe("readDocumentText on Word styles and PDF additions", () => {
  it("marks a subscript set directly, and leaves plain numbers", async () => {
    const text = await readDocumentText(fixturePath("下付き.docx"));
    assert.deepEqual(text.split("\n"), ["第1条 H_(2)O", "第2条 102円"]);
  });

  it("refuses superscripts and subscripts set through a Word style", async () => {
    const styled = fixturePath("上付きのスタイル.docx");
    await assert.rejects(readDocumentText(styled), carries(STYLED_SCRIPT_MESSAGE));
  });

  it("keeps each table column apart, empty cells included, in Word, HTML and Markdown", async () => {
    const word = await readDocumentText(fixturePath("丸の表.docx"));
    assert.deepEqual(word.split("\n").slice(1), ["対象 | 許可 | 禁止", "出張 | ○ |", "残業 | | ○"]);
    const html = "<table><tr><td>出張</td><td>○</td><td></td></tr></table>";
    assert.notEqual(
      htmlToText(html),
      htmlToText(html.replace("<td>○</td><td></td>", "<td></td><td>○</td>")),
    );
    const markdown = "| 対象 | 許可 | 禁止 |\n|---|---|---|\n| 出張 | ○ | |";
    assert.equal(markdownToText(markdown).split("\n")[1], "出張 | ○ |");
  });

  it("says in each style message when an unused style stops the read too", () => {
    assert.match(HIDDEN_STYLE_MESSAGE, /使っていないスタイルでも止まります。スタイルの定義から/);
    assert.match(STYLED_SCRIPT_MESSAGE, /どこにも使っていない文字のスタイルなら止まりません/);
    assert.match(STYLED_SCRIPT_MESSAGE, /使っていなくても止まります）。スタイルの定義から/);
  });

  it("refuses a Word file whose hidden text comes from a style", async () => {
    await assert.rejects(
      readDocumentText(fixturePath("スタイルの隠し文字.docx")),
      carries(HIDDEN_STYLE_MESSAGE),
    );
  });

  it("refuses a PDF with a text box added in an editor", async () => {
    await assert.rejects(
      readDocumentText(fixturePath("テキストボックス.pdf")),
      /テキストボックス）は読めません/,
    );
  });
});
