import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { htmlToReading, htmlToText } from "../src/core/htmlText.js";
import { markdownToReading } from "../src/core/markdownText.js";
import { readDocument } from "../src/node/readDocument.js";
import { fixturePath } from "./helpers.js";
import { inFolder, wordWith } from "./wordFiles.js";

const tableRow = (first: string, second: string): string => `<tr><td>${first}<td>${second}`;

// Each pair reads as the same text; only where the box or a word sits differs.
const SAME_TEXT_PAIRS: [string, string, string][] = [
  [
    "a box on the last row of one table or the first row of the next",
    `<table>${tableRow("国内", "許可")}${tableRow("出張", "☑")}</table><p></p><table>${tableRow("海外", "禁止")}</table>`,
    `<table>${tableRow("国内", "許可")}</table><p></p><table>${tableRow("出張", "☑")}${tableRow("海外", "禁止")}</table>`,
  ],
  [
    "a cell spanning two columns or one cell next to an empty one",
    "<table><tr><td>項目<td>国内<td>海外<tr><td>許可<td colspan=2>☑</table>",
    "<table><tr><td>項目<td>国内<td>海外<tr><td>許可<td>☑<td></table>",
  ],
  [
    "a column merged downwards or an empty cell under it",
    "<table><tr><td rowspan=2>国内<td>A<tr><td>☑</table>",
    "<table><tr><td>国内<td>A<tr><td><td>☑</table>",
  ],
  [
    "a word in the first cell or in the paragraph before the table",
    "<table><tr><td><p>国内</p><p>☑</p><tr><td>海外</table>",
    "<p>国内</p><table><tr><td>☑<tr><td>海外</table>",
  ],
  [
    "a box as a cell's second paragraph or the next row's first",
    "<table><tr><td><p>国内</p><p>☑</p><tr><td><p></p><p>海外</p></table>",
    "<table><tr><td><p>国内</p><p></p><tr><td><p>☑</p><p>海外</p></table>",
  ],
  [
    "a box in a table's caption or its first row",
    "<table><tr><td>O<td><table><caption> ☑</caption><tr><td>X</table></table>",
    "<table><tr><td>O<td><table><tr><td>☑ X</table></table>",
  ],
];

describe("htmlToReading keeps where each piece of text sits", () => {
  SAME_TEXT_PAIRS.forEach(([name, first, second]) => {
    void it(`tells apart ${name}`, () => {
      const [a, b] = [htmlToReading(first), htmlToReading(second)];
      assert.equal(a.text, b.text);
      assert.notEqual(a.layout, b.layout);
    });
  });

  it("reads the same layout from the same page, and the text htmlToText reads", () => {
    SAME_TEXT_PAIRS.flatMap(([, first, second]) => [first, second]).forEach((html) => {
      assert.deepEqual(htmlToReading(html), htmlToReading(html));
      assert.equal(htmlToReading(html).text, htmlToText(html));
    });
  });

  it("keeps the layout when only styling, source line breaks or hidden parts change", () => {
    const page = "<table><tr><td>国内<td><p>申請 する</p><p>☑</p></table>";
    const same = [
      "<table><tr><td><b>国</b>内<td><p>申請 <span>する</span></p><p><em>☑</em></p></table>",
      "<table>\n  <tr>\n    <td>国内\n    <td><p>申請\n      する</p>\n<p>☑</p>\n</table>",
      "<table><tr><td>国内<span hidden>旧</span><td><p>申請 する</p><p>☑</p><p hidden>☐</p></table>",
      "<table><tr><td>国内<td><p>申請 する</p><p>☑</p><tr hidden><td>古い行</table>",
    ];
    same.forEach((html) => assert.equal(htmlToReading(html).layout, htmlToReading(page).layout));
  });

  it("changes the layout when visible text moves between blocks", () => {
    const page = "<p>第1条 申請する。</p><p>第2条 承認する。</p>";
    const joined = "<p>第1条 申請する。<br>第2条 承認する。</p>";
    assert.notEqual(htmlToReading(page).layout, htmlToReading(joined).layout);
  });
});

describe("markdownToReading keeps where each table ends", () => {
  it("tells one table from two with the same rows", () => {
    const header = "| 国内 | 許可 |\n|---|---|";
    const one = `${header}\n| 出張 | ☑ |\n| 海外 | 禁止 |`;
    const two = `${header}\n| 出張 | ☑ |\n\n| 海外 | 禁止 |\n|---|---|`;
    const [a, b] = [markdownToReading(one), markdownToReading(two)];
    assert.equal(a.text, b.text);
    assert.notEqual(a.layout, b.layout);
  });
});

const said = (text: string): string => `<w:r><w:t>${text}</w:t></w:r>`;
const paragraph = (inside: string): string => `<w:p>${inside}</w:p>`;
const cell = (inside: string, properties = ""): string =>
  `<w:tc><w:tcPr>${properties}</w:tcPr>${inside}</w:tc>`;
const textCell = (text: string, properties = ""): string =>
  cell(paragraph(text === "" ? "" : said(text)), properties);
const row = (cells: string): string => `<w:tr>${cells}</w:tr>`;
const table = (rows: string, columns: number): string =>
  `<w:tbl><w:tblPr/><w:tblGrid>${'<w:gridCol w:w="1800"/>'.repeat(columns)}</w:tblGrid>${rows}</w:tbl>`;
const tick =
  '<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="1"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:t>☒</w:t></w:r></w:sdtContent></w:sdt>';

const WORD_PAIRS: [string, string, string][] = [
  [
    "a box moved to the next row of a one-column table",
    table(row(cell(paragraph(said("国内")) + paragraph(tick))) + row(textCell("海外")), 1),
    table(row(textCell("国内")) + row(cell(paragraph(tick) + paragraph(said("海外")))), 1),
  ],
  [
    "a box on either side of a table boundary",
    table(row(textCell("国内")) + row(cell(paragraph(tick))), 1) +
      paragraph("") +
      table(row(textCell("海外")), 1),
    table(row(textCell("国内")), 1) +
      paragraph("") +
      table(row(cell(paragraph(tick))) + row(textCell("海外")), 1),
  ],
  [
    "a box spanning two columns or next to an empty cell",
    table(
      row(textCell("項目") + textCell("国内") + textCell("海外")) +
        row(textCell("許可") + cell(paragraph(tick), '<w:gridSpan w:val="2"/>')),
      3,
    ),
    table(
      row(textCell("項目") + textCell("国内") + textCell("海外")) +
        row(textCell("許可") + cell(paragraph(tick)) + textCell("")),
      3,
    ),
  ],
  [
    "a column merged downwards or left empty",
    table(
      row(textCell("国内", '<w:vMerge w:val="restart"/>') + textCell("A")) +
        row(textCell("", "<w:vMerge/>") + cell(paragraph(tick))),
      2,
    ),
    table(row(textCell("国内") + textCell("A")) + row(textCell("") + cell(paragraph(tick))), 2),
  ],
];

describe("readDocument keeps where each box sits in a Word table", () => {
  WORD_PAIRS.forEach(([name, first, second]) => {
    void it(`tells apart ${name}`, () =>
      inFolder(async (folder) => {
        const a = await readDocument(await wordWith(folder, first));
        const b = await readDocument(await wordWith(folder, second));
        assert.equal(a.text, b.text);
        assert.notEqual(a.layout, b.layout);
        assert.deepEqual(await readDocument(await wordWith(folder, first)), a);
      }));
  });

  it("reads a layout for Word and web pages, and none for text or PDF", async () => {
    assert.equal(typeof (await readDocument(fixturePath("丸の表.docx"))).layout, "string");
    await inFolder(async (folder) => {
      const page = path.join(folder, "rules.html");
      await writeFile(page, "<p>第1条 申請する。</p>");
      assert.equal(
        (await readDocument(page)).layout,
        htmlToReading("<p>第1条 申請する。</p>").layout,
      );
    });
    assert.equal((await readDocument(fixturePath("出張規程.pdf"))).layout, null);
    assert.equal((await readDocument(fixturePath("出張規程-sjis.txt"))).layout, null);
  });
});
