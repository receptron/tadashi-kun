import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { htmlToReading, htmlToText } from "../src/core/htmlText.js";
import { markdownToReading } from "../src/core/markdownText.js";
import { TOUCHING_TABLES_MESSAGE } from "../src/core/wordMessages.js";
import { readDocument } from "../src/node/readDocument.js";
import { fixturePath } from "./helpers.js";
import { inFolder, refusesWith, wordWith } from "./wordFiles.js";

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
    "which of two cells spans two columns",
    "<table><tr><td>国内<td>海外<td>その他<tr><td colspan=2>☑<td></table>",
    "<table><tr><td>国内<td>海外<td>その他<tr><td>☑<td colspan=2></table>",
  ],
  [
    "which of two cells reaches down a row",
    "<table><tr><td rowspan=2>☑<td><tr><td></table>",
    "<table><tr><td>☑<td rowspan=2><tr><td></table>",
  ],
  [
    "a row on either side of a row group boundary",
    "<table><tbody><tr><th scope=rowgroup>国内<td>許可<tr><td>出張<td>☑</tbody><tbody><tr><td>海外<td>禁止</table>",
    "<table><tbody><tr><th scope=rowgroup>国内<td>許可</tbody><tbody><tr><td>出張<td>☑<tr><td>海外<td>禁止</table>",
  ],
  [
    "a footer row written first or a first row group of its own",
    "<table><tfoot><tr><td>☑</tfoot><tbody><tr><td>海外</table>",
    "<table><tbody><tr><td>☑</tbody><tbody><tr><td>海外</table>",
  ],
  [
    "a box inside an element this reader does not know",
    "<p>許可<x-box>☑</x-box></p>",
    "<p>許可☑</p>",
  ],
  [
    "a box one line lower in preformatted text",
    "<table><tr><td><pre>国内\n海外</pre><td><pre>\n☑\n</pre></table>",
    "<table><tr><td><pre>国内\n海外</pre><td><pre>\n\n☑</pre></table>",
  ],
  [
    "a box pushed right by full-width spaces",
    "<p>国内海外</p><p>　　☑</p>",
    "<p>国内海外</p><p>☑</p>",
  ],
  [
    "a box pushed right by no-break spaces",
    "<p>国内海外</p><p>&nbsp;&nbsp;☑</p>",
    "<p>国内海外</p><p>☑</p>",
  ],
  [
    "a box below an empty row a merged cell reaches across",
    "<table><tr><td rowspan=3>国内<td>A<tr height=30></tr><tr><td>☑</table>",
    "<table><tr><td rowspan=3>国内<td>A<tr><td>☑<tr height=30></tr></table>",
  ],
  [
    "a box after a line break in a caption",
    "<table><caption><br>☑</caption><tr><td>x</table>",
    "<table><caption>☑</caption><tr><td>x</table>",
  ],
  [
    "marks written left to right or right to left",
    "<p>国内　海外</p><p><bdo dir=ltr>☑　☐</bdo></p>",
    "<p>国内　海外</p><p><bdo dir=rtl>☑　☐</bdo></p>",
  ],
  [
    "marks in a run of text turned right to left",
    "<p>国内　海外</p><p><span dir=rtl>☑　☐</span></p>",
    "<p>国内　海外</p><p><span>☑　☐</span></p>",
  ],
  [
    "a box aligned to either end of a merged cell",
    "<table><tr><td>国内<td>海外<tr><td colspan=2 align=left>☑</table>",
    "<table><tr><td>国内<td>海外<tr><td colspan=2 align=right>☑</table>",
  ],
  [
    "a box at the top or bottom of a tall cell",
    "<table><tr><td>国内<br>海外<td valign=top>☑</table>",
    "<table><tr><td>国内<br>海外<td valign=bottom>☑</table>",
  ],
  [
    "a box one line lower in a text box",
    "<textarea>国内\n☑</textarea>",
    "<textarea>国内\n\n☑</textarea>",
  ],
  [
    "a box in the second or the first item of a list",
    "<ol><li>国内<li><li>☑</ol>",
    "<ol><li>国内<li>☑<li></ol>",
  ],
  [
    "a box before or after an empty checkbox",
    "<p><input type=checkbox>☑</p>",
    "<p>☑<input type=checkbox></p>",
  ],
  [
    "a box placed elsewhere in a drawing",
    "<svg><text x=10 y=25>☑</text></svg>",
    "<svg><text x=80 y=25>☑</text></svg>",
  ],
  [
    "a box below a rule in a caption",
    "<table><caption><hr>☑</caption><tr><td>x</table>",
    "<table><caption>☑</caption><tr><td>x</table>",
  ],
  ["a box isolated from the text before it", "<p>a<bdi>☑ b</bdi></p>", "<p>a☑ b</p>"],
  [
    "a box below an empty paragraph given a height",
    '<p>国内</p><p style="height:3em"></p><p>☑</p>',
    "<p>国内</p><p>☑</p>",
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
      "<table><tbody><tr><td>国内<td><p>申請 する</p><p>☑</p></tbody><tbody><tr hidden><td>古</table>",
      '<table><tr><td colspan="01">国内<td rowspan=x><p>申請 する</p><p>☑</p></table>',
      "<p></p><table><tr><td>国内<td><p>申請 する</p><p>☑</p></table><div></div>",
      '<table><tr><td>国内<input type="hidden" value="x"><td><p>申請 する</p><p>☑</p></table>',
      '<table><tr><td>国<meta itemprop="n" content="x">内<link itemprop="u" href="x"><td><p>申請 する</p><p>☑</p></table>',
      // The read text still shows the nested table's brackets; only the layout is the same.
      "<table><tr><td>国内<td><p>申請\t\tする</p><p>☑</p><table><tbody><tr hidden><td>旧</table></table>",
    ];
    same.forEach((html) => assert.equal(htmlToReading(html).layout, htmlToReading(page).layout));
  });

  it("keeps the layout when the same attributes are written in another order", () => {
    const [a, b] = [
      htmlToReading("<table><tr><td align=left valign=top>☑</table>"),
      htmlToReading("<table><tr><td valign=top align=left>☑</table>"),
    ];
    assert.equal(a.layout, b.layout);
  });

  it("keeps the layout when a styling tag carrying the same attributes changes", () => {
    const [a, b] = [
      htmlToReading("<p><span dir=rtl>☑☐</span></p>"),
      htmlToReading("<p><b dir=rtl>☑☐</b></p>"),
    ];
    assert.equal(a.layout, b.layout);
  });

  it("changes the layout when visible text moves between blocks", () => {
    const page = "<p>第1条 申請する。</p><p>第2条 承認する。</p>";
    const joined = "<p>第1条 申請する。<br>第2条 承認する。</p>";
    assert.notEqual(htmlToReading(page).layout, htmlToReading(joined).layout);
  });
});

describe("markdownToReading keeps where each table ends", () => {
  it("tells a box in the third item from one in the second", () => {
    const [a, b] = [markdownToReading("1. 国内\n2.\n3. ☑"), markdownToReading("1. 国内\n2. ☑\n3.")];
    assert.equal(a.text, b.text);
    assert.notEqual(a.layout, b.layout);
  });

  it("tells a box after no-break spaces from one without", () => {
    const [a, b] = [
      markdownToReading("|国内海外|\n|---|\n|&nbsp;&nbsp;&nbsp;&nbsp;☑|"),
      markdownToReading("|国内海外|\n|---|\n|☑|"),
    ];
    assert.equal(a.text, b.text);
    assert.notEqual(a.layout, b.layout);
  });

  it("tells one table from two with the same rows", () => {
    const header = "| 国内 | 許可 |\n|---|---|";
    const one = `${header}\n| 出張 | ☑ |\n| 海外 | 禁止 |`;
    const two = `${header}\n| 出張 | ☑ |\n\n| 海外 | 禁止 |\n|---|---|`;
    const [a, b] = [markdownToReading(one), markdownToReading(two)];
    assert.equal(a.text, b.text);
    assert.notEqual(a.layout, b.layout);
  });
});

describe("layout of empty anchors and blank paragraphs", () => {
  it("keeps the layout when an empty anchor sits inside a word", () => {
    assert.equal(
      htmlToReading("<p>国<span id=a></span>内</p>").layout,
      htmlToReading("<p>国内</p>").layout,
    );
  });

  it("keeps the layout when an empty anchor holds only spaces HTML folds", () => {
    const plain = htmlToReading('<p>国<a id="x"></a> 内</p>');
    const spaced = htmlToReading('<p>国<a id="x">\n</a> 内</p>');
    assert.equal(spaced.text, plain.text);
    assert.equal(spaced.layout, plain.layout);
    assert.notEqual(
      htmlToReading('<pre>国<a id="x">\n</a> 内</pre>').layout,
      htmlToReading('<pre>国<a id="x"></a> 内</pre>').layout,
    );
    assert.notEqual(
      htmlToReading('<p>国<a href="#x"> </a>内</p>', { layoutSpaces: "verbatim" }).layout,
      htmlToReading("<p>国 内</p>", { layoutSpaces: "verbatim" }).layout,
    );
  });

  it("keeps the layout when a blank paragraph follows a table", () => {
    const [a, b] = [
      htmlToReading(
        "<table><tr><td>a</table><p></p><p>b</p><table><tr><td>c</table><table><tr><td>d</table>",
      ),
      htmlToReading(
        "<table><tr><td>a</table><p>b</p><table><tr><td>c</table><table><tr><td>d</table>",
      ),
    ];
    assert.equal(a.layout, b.layout);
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
    "which of two cells spans two columns",
    table(
      row(textCell("国内") + textCell("海外") + textCell("その他")) +
        row(cell(paragraph(tick), '<w:gridSpan w:val="2"/>') + textCell("")),
      3,
    ),
    table(
      row(textCell("国内") + textCell("海外") + textCell("その他")) +
        row(cell(paragraph(tick)) + textCell("", '<w:gridSpan w:val="2"/>')),
      3,
    ),
  ],
  [
    "a box pushed right by a tab",
    table(row(textCell("国内")) + row(cell(paragraph("<w:r><w:tab/></w:r>" + tick))), 1),
    table(row(textCell("国内")) + row(cell(paragraph(tick))), 1),
  ],
  [
    "a box pushed right by spaces",
    table(
      row(textCell("国内      海外")) +
        row(cell(paragraph('<w:r><w:t xml:space="preserve">               ☑</w:t></w:r>'))),
      1,
    ),
    table(row(textCell("国内      海外")) + row(cell(paragraph(said("☑")))), 1),
  ],
  [
    "a box above or below an empty paragraph in its cell",
    table(
      row(
        cell(paragraph(said("国内")) + paragraph(said("海外"))) +
          cell(paragraph(tick) + paragraph("")),
      ),
      2,
    ),
    table(
      row(
        cell(paragraph(said("国内")) + paragraph(said("海外"))) +
          cell(paragraph("") + paragraph(tick)),
      ),
      2,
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

  it("keeps the layout when a bookmark is added", () =>
    inFolder(async (folder) => {
      const mark = '<w:bookmarkStart w:id="0" w:name="_Toc123"/><w:bookmarkEnd w:id="0"/>';
      const a = await readDocument(await wordWith(folder, paragraph(said("国内") + said("☑"))));
      const b = await readDocument(
        await wordWith(folder, paragraph(mark + said("国") + mark + said("内") + said("☑"))),
      );
      assert.deepEqual(b, a);
    }));

  it("refuses Word tables with nothing between them, whichever pair touches", () =>
    inFolder(async (folder) => {
      const one = (text: string): string => table(row(textCell(text)), 1);
      const blank = paragraph("");
      await Promise.all(
        [
          one("国内") + one("☑") + blank + one("海外"),
          one("国内") + blank + one("☑") + one("海外"),
        ].map(async (body) =>
          assert.rejects(
            readDocument(await wordWith(folder, body)),
            refusesWith(TOUCHING_TABLES_MESSAGE),
          ),
        ),
      );
    }));

  it("keeps the layout when empty paragraphs come and go between paragraphs", () =>
    inFolder(async (folder) => {
      const rules = [paragraph(said("第1条 申請する。")), paragraph(said("第2条 承認する。"))];
      const spaced = [paragraph(""), rules[0], paragraph(""), paragraph(""), rules[1]];
      const a = await readDocument(await wordWith(folder, rules.join("")));
      const b = await readDocument(await wordWith(folder, spaced.join("")));
      assert.deepEqual(b, a);
    }));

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
