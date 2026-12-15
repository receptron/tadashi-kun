import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import JSZip from "jszip";
import { hasFormValues } from "../src/core/htmlForms.js";
import { htmlToText } from "../src/core/htmlText.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { fixturePath } from "./helpers.js";

const table = (...rows: string[]): string =>
  `<table>${rows.map((cells) => `<tr>${cells}</tr>`).join("")}</table>`;

describe("htmlToText with merged cells", () => {
  it("counts every column a merged cell covers, so a mark keeps its column", () => {
    const merged = htmlToText(table('<td colspan="2">出張</td><td>○</td>'));
    assert.equal(merged, htmlToText(table("<td>出張</td><td></td><td>○</td>")));
    assert.notEqual(merged, htmlToText(table('<td colspan="2">出張</td><td></td><td>○</td>')));
    assert.equal(htmlToText(table('<td colspan="2">a</td>', "<td>b</td><td>c</td>")), "a |\nb | c");
  });

  it("counts a cell reaching down from above in every row it covers", () => {
    const html = table(
      '<td rowspan="2">出張</td><td>○</td><td></td>',
      "<td></td><td>○</td>",
      "<td>研修</td><td>○</td>",
    );
    assert.equal(htmlToText(html), "出張 | ○ |\n| | ○\n研修 | ○");
    const moved = html.replace("<td></td><td>○</td>", "<td>○</td><td></td>");
    assert.equal(htmlToText(moved).split("\n")[1], "| ○ |");
  });

  it("keeps a column covered at the end of a row, and spans that cover the rest of the table", () => {
    assert.equal(htmlToText(table('<td>a</td><td rowspan="2">b</td>', "<td>c</td>")), "a | b\nc |");
    const rest = table('<td rowspan="0">a</td><td>1</td>', "<td>2</td>", "<td>3</td>");
    assert.equal(htmlToText(rest), "a | 1\n| 2\n| 3");
  });

  it("reads a span it cannot use as one column, and ignores spans of hidden cells", () => {
    ["0", "-2", "x", ""].forEach((span) =>
      assert.equal(htmlToText(table(`<td colspan="${span}">a</td><td>b</td>`)), "a | b", span),
    );
    const hidden = table('<td hidden rowspan="2">x</td><td>a</td>', "<td>b</td>");
    assert.equal(htmlToText(hidden), "a\nb");
  });

  it("keeps the grid of a nested table apart from the table around it", () => {
    const inner = table('<td rowspan="2">i</td><td>j</td>', "<td>k</td>");
    const html = table(`<td>a</td><td>${inner}</td><td>○</td>`, "<td>b</td><td></td><td>○</td>");
    assert.deepEqual(htmlToText(html).split("\n").at(-1), "b | | ○");
  });
});

describe("htmlToText with checkboxes and suggestion lists", () => {
  it("marks a checkbox only when asked, ticked or not", () => {
    const html = '<p>第1条 <input type="checkbox" checked>許可 <input type="CHECKBOX">禁止</p>';
    assert.equal(htmlToText(html, { checkboxes: "mark" }), "第1条 ☑許可 ☐禁止");
    assert.equal(htmlToText(html), "第1条 許可 禁止");
    assert.equal(htmlToText('<input type="text" value="x">', { checkboxes: "mark" }), "");
    assert.equal(
      htmlToText('<div hidden><input type="checkbox"></div>', { checkboxes: "mark" }),
      "",
    );
  });

  it("does not read the suggestions of a datalist", () => {
    const html =
      '<p>第1条 区分</p><datalist id="k"><option>許可</option><option>禁止</option></datalist>';
    assert.equal(htmlToText(html), "第1条 区分");
  });
});

describe("hasFormValues with controls nobody sees", () => {
  it("skips a value inside anything hidden, and finds one that is shown", () => {
    [
      '<template><input value="x"></template>',
      "<div hidden><select><option>a</option></select></div>",
      '<div aria-hidden="true"><input type="checkbox" checked></div>',
      '<input hidden value="x">',
    ].forEach((html) => assert.equal(hasFormValues(html), false, html));
    assert.equal(hasFormValues('<template></template><p><input value="x"></p>'), true);
    assert.equal(hasFormValues('<div hidden></div><input value="x">'), true);
  });
});

const W14 = 'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"';

const contentControl = (checked: boolean): string =>
  `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${checked ? 1 : 0}"/></w14:checkbox></w:sdtPr>` +
  `<w:sdtContent><w:r><w:t>${checked ? "☒" : "☐"}</w:t></w:r></w:sdtContent></w:sdt>`;

const formCheckbox = (checked: boolean): string =>
  [
    `<w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:checkBox><w:default w:val="${checked ? 1 : 0}"/>`,
    "</w:checkBox></w:ffData></w:fldChar></w:r><w:r><w:instrText> FORMCHECKBOX </w:instrText></w:r>",
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
  ].join("");

// A real Word file with its body swapped, so only the checkbox differs between runs.
const wordWith = async (folder: string, checkbox: string): Promise<string> => {
  const zip = await JSZip.loadAsync(await readFile(fixturePath("出張規程.docx")));
  const document = await zip.file("word/document.xml")?.async("string");
  if (document === undefined) throw new Error("出張規程.docx に本文がありません");
  const body = `<w:body><w:p>${checkbox}<w:r><w:t>出張を許可する</w:t></w:r></w:p></w:body>`;
  const replaced = document
    .replace(/<w:body>[\s\S]*<\/w:body>/, body)
    .replace("<w:document ", `<w:document ${W14} `);
  zip.file("word/document.xml", replaced);
  const file = path.join(folder, `${Math.random().toString(16).slice(2)}.docx`);
  await writeFile(file, await zip.generateAsync({ type: "uint8array" }));
  return file;
};

describe("readDocumentText on a Word file with checkboxes", () => {
  it("reads whether each kind of Word checkbox is ticked", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "tadashi-checkbox-"));
    try {
      const read = async (checkbox: string): Promise<string> =>
        readDocumentText(await wordWith(folder, checkbox));
      assert.equal(await read(contentControl(true)), "☑出張を許可する");
      assert.equal(await read(contentControl(false)), "☐出張を許可する");
      assert.equal(await read(formCheckbox(true)), "☑出張を許可する");
      assert.equal(await read(formCheckbox(false)), "☐出張を許可する");
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
