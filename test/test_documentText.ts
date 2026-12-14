import assert from "node:assert/strict";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { decodeText } from "../src/core/decodeText.js";
import { chooseFormat } from "../src/core/documentFormat.js";
import { htmlToText } from "../src/core/htmlText.js";
import { markdownToText } from "../src/core/markdownText.js";
import { joinWrappedLines } from "../src/core/pdfText.js";
import {
  MAX_DOCUMENT_BYTES,
  readDocumentText,
  UnreadableDocument,
} from "../src/node/readDocument.js";
import { examplePath, fixturePath } from "./helpers.js";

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
        "第3条 図日帰りは 除く。",
      ].join("\n"),
    );
  });

  it("keeps table cells, and drops dividers, rules and fences", () => {
    const markdown = ["| 区分 | 金額 |", "| --- | :---: |", "---", "```", "第1条 本文", "```"].join(
      "\n",
    );
    assert.equal(markdownToText(markdown), ["区分 金額", "第1条 本文"].join("\n"));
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
        "区分 金額",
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
    assert.equal(htmlToText(row), "第1条 本文");
    assert.equal(htmlToText("<pre>一行目\n二行目</pre>"), "一行目\n二行目");
  });

  it("shows the content of a page that never closes <head>, and hides templates", () => {
    assert.equal(htmlToText("<head><title>T</title><p>第1条 本文"), "第1条 本文");
    assert.equal(htmlToText("A<template><div>X</div></template>B"), "AB");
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

describe("splitArticles with spaced article numbers", () => {
  it("reads 「第 1 条」 as 第1条", () => {
    assert.deepEqual(labels("第 1 条 申請する。\n第　２　条 休む。\n第 3 条の2 届け出る。"), [
      "第1条",
      "第２条",
      "第3条の2",
    ]);
    assert.deepEqual(labels("第 1 条 の 2 本文\n第 1 条の 3 本文"), ["第1条の2", "第1条の3"]);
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
  });

  it("refuses formats it cannot read, and says what to save as instead", () => {
    for (const name of ["a.doc", "a.xlsx", "a.PPTX", "a.pages", "a.rtf", "a.odt"]) {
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
