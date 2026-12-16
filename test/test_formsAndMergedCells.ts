import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import JSZip from "jszip";
import mammoth from "mammoth";
import { FORM_VALUES_MESSAGE, formProblem } from "../src/core/htmlForms.js";
import { TOO_MANY_MERGED_MESSAGE } from "../src/core/htmlTable.js";
import { CHECKBOX_VALUE_MESSAGE } from "../src/core/wordCheckboxes.js";
import { HIDDEN_TEXT_MESSAGE } from "../src/core/wordHidden.js";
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
    const inner = table('<td rowspan="3">i</td><td>j</td>', "<td>k</td>");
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

describe("htmlToText with merged cells across rows and groups", () => {
  it('lets rowspan="0" cover the rest of its group, however long', () => {
    const rows = Array.from({ length: 4 }, (_, index) => `<td>${index}</td>`);
    const html = table('<td rowspan="0">a</td><td>x</td>', ...rows);
    assert.equal(htmlToText(html), "a | x\n| 0\n| 1\n| 2\n| 3");
    const many = Array.from({ length: 65535 }, () => "<td>b</td>");
    const last = htmlToText(table('<td rowspan="0">a</td><td>x</td>', ...many))
      .split("\n")
      .at(-1);
    assert.equal(last, "| b");
  });

  it("stops a merged cell at the end of its thead, tbody or tfoot, with or without end tags", () => {
    const explicit =
      '<table><thead><tr><th rowspan="0">A</th></tr></thead><tbody><tr><td>B</td></tr></tbody></table>';
    assert.equal(htmlToText(explicit), "A\nB");
    const omitted = '<table><thead><tr><th rowspan="3">A<th>x<tbody><tr><td>B<td>y</table>';
    assert.equal(htmlToText(omitted), "A | x\nB | y");
    const bareAfter =
      '<table><thead><tr><th rowspan="0">A</th></tr></thead><tr><td>B</td></tr></table>';
    assert.equal(htmlToText(bareAfter), "A\nB");
    const bareBefore = '<table><tr><td rowspan="0">A<td>x</tr><tbody><tr><td>B<td>y</table>';
    assert.equal(htmlToText(bareBefore), "A | x\nB | y");
  });

  it("counts a hidden row as one the cell above covers", () => {
    ["hidden", 'aria-hidden="true"'].forEach((hide) => {
      const html = `<table><tr><td rowspan="2">A<td>B<tr ${hide}><td>C<tr><td>D<td>E</table>`;
      assert.equal(htmlToText(html), "A | B\nD | E", hide);
    });
  });

  it("keeps the columns of a merged cell whose end tag was left out", () => {
    const closed = htmlToText(table('<td colspan="2">A</td><th>B</th>'));
    assert.equal(closed, "A | | B");
    assert.equal(htmlToText('<table><tr><td colspan="2">A<th>B</tr></table>'), closed);
    const hiddenInside = '<table><tr><td colspan="2">A<th hidden>x</th><th>B</th></tr></table>';
    assert.equal(htmlToText(hiddenInside), closed);
  });
});

describe("htmlToText with a limit on merged cells", () => {
  it("counts wide spans in full, and stops when merged cells would add too many columns", () => {
    assert.equal(htmlToText(table('<td colspan="3">a</td><td>b</td>')), "a | | | b");
    const wide = (count: number): string =>
      table(...Array.from({ length: count }, () => '<td colspan="5000">a</td>'));
    assert.equal(htmlToText(wide(1001)).split("\n").length, 1001);
    assert.throws(() => htmlToText(wide(1002)), { message: TOO_MANY_MERGED_MESSAGE });
    const half = wide(501);
    assert.doesNotThrow(() => htmlToText(half));
    assert.throws(() => htmlToText(half + half), { message: TOO_MANY_MERGED_MESSAGE });
  });

  it("counts the spans carried into every row, hidden rows too", () => {
    const hiddenRows = (count: number): string =>
      '<table><tr><td colspan="1000" rowspan="0">A</td></tr>' +
      "<tr hidden><td>x</td></tr>".repeat(count) +
      "</table>";
    assert.equal(htmlToText(hiddenRows(999)), htmlToText(hiddenRows(0)));
    assert.throws(() => htmlToText(hiddenRows(1000)), { message: TOO_MANY_MERGED_MESSAGE });
  });

  it("covers every column of a cell merged both ways, and stops a rowspan at 65534 rows", () => {
    assert.equal(
      htmlToText(table('<td rowspan="2" colspan="2">A<td>B', "<td>C")),
      "A | | B\n| | C",
    );
    const rows = Array.from({ length: 65534 }, () => "<td>b</td>");
    const lines = htmlToText(table('<td rowspan="70000">a</td>', ...rows)).split("\n");
    assert.deepEqual(lines.slice(-2), ["| b", "b"]);
  });

  it("reads a span only after ASCII spaces, as HTML does", () => {
    ["\u00a02", "\u30002"].forEach((span) => {
      assert.equal(htmlToText(table(`<td colspan="${span}">A<td>B`)), "A | B", span);
      assert.equal(htmlToText(table(`<td rowspan="${span}">A<td>B`, "<td>C")), "A | B\nC", span);
    });
    assert.equal(htmlToText(table('<td colspan=" \t2">A<td>B')), "A | | B");
  });
});

describe("htmlToText and formProblem on tables a browser rebuilds", () => {
  const read = (html: string): [string, string | null] => [htmlToText(html), formProblem(html)];

  it("keeps a hidden cell hidden whatever it holds", () => {
    const html =
      "<table><tr><td hidden><svg><metadata><th>X</th></metadata></svg>秘密</td></tr></table>";
    assert.deepEqual(read(html), ["", null]);
  });

  it("finds a shown control that an element out of place does not hide", () => {
    [
      ["<table><tr><td>A</td></tr><div hidden><tr><td>B<input value=1></table>", "A\nB"],
      ["<table><tr><td>A</td><div hidden><td>B<input value=1></table>", "A | B"],
      ["<table><tr><td hidden>X<caption>Y<input value=1></caption></table>", "Y"],
    ].forEach(([html, text]) => assert.deepEqual(read(html), [text, FORM_VALUES_MESSAGE], html));
  });

  it("ignores end tags a browser ignores", () => {
    [
      "<table><tr><td>A<template></tr>X</template></table>",
      "<table><tr><td>A<th hidden>B</td>X</table>",
    ].forEach((html) => assert.equal(htmlToText(html), "A", html));
  });

  it("counts merged cells in the rows and groups a browser makes", () => {
    assert.equal(
      htmlToText("<table><tr><td rowspan=0>A<td>B</tr></tbody><tr><td>C</table>"),
      "A | B\nC",
    );
    assert.equal(htmlToText("<table><td colspan=2>A<td>B</table>"), "A | | B");
    const inner = "<table><td rowspan=3>I</table>";
    assert.equal(
      htmlToText(`<table><tr><td>O${inner}</td></tr><tr><td>P<td>Q</table>`),
      "O\nI\nP | Q",
    );
  });

  it("stops at an empty select on its own", () => {
    assert.equal(formProblem("<select></select>"), FORM_VALUES_MESSAGE);
  });
});

describe("formProblem with suggestion lists", () => {
  it("skips a control written inside a datalist, where a browser keeps it unseen", () => {
    [
      "<select><option>A</option></select>",
      '<input value="x">',
      '<div><input value="x"></div>',
    ].forEach((control) =>
      assert.equal(formProblem(`<datalist id="k">${control}</datalist>`), null, control),
    );
  });

  it("finds a control after a datalist ends, however it ends", () => {
    [
      '<datalist id="k"><option>A</option></datalist><input list="k" value="x">',
      '<div><datalist></div><input value="x">',
      '<p>第1条<datalist><option>A</option></p><input value="x">',
    ].forEach((html) => assert.equal(formProblem(html), FORM_VALUES_MESSAGE, html));
    assert.equal(formProblem("<datalist><option>A"), null);
  });
});

describe("formProblem with controls nobody sees", () => {
  it("skips a value inside anything hidden, and finds one that is shown", () => {
    [
      '<template><input value="x"></template>',
      "<div hidden><select><option>a</option></select></div>",
      '<div aria-hidden="true"><input type="checkbox" checked></div>',
      '<input hidden value="x">',
    ].forEach((html) => assert.equal(formProblem(html), null, html));
    assert.equal(formProblem('<template></template><p><input value="x"></p>'), FORM_VALUES_MESSAGE);
    assert.equal(formProblem('<div hidden></div><input value="x">'), FORM_VALUES_MESSAGE);
  });
});

const MAIN = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WORD_2010 = "http://schemas.microsoft.com/office/word/2010/wordml";
const W14 = `xmlns:w14="${WORD_2010}"`;

const cell = (text: string, properties = ""): string =>
  `<w:tc>${properties === "" ? "" : `<w:tcPr>${properties}</w:tcPr>`}<w:p>${text === "" ? "" : `<w:r><w:t>${text}</w:t></w:r>`}</w:p></w:tc>`;

const MERGED_TABLE = [
  "<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid>",
  `<w:tr>${cell("出張", '<w:gridSpan w:val="2"/>')}${cell("○")}</w:tr>`,
  `<w:tr>${cell("A", '<w:vMerge w:val="restart"/>')}${cell("")}${cell("B")}</w:tr>`,
  `<w:tr>${cell("", "<w:vMerge/>")}${cell("")}${cell("C")}</w:tr>`,
  "</w:tbl>",
].join("");

const contentControl = (checked: boolean): string =>
  `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${checked ? 1 : 0}"/></w14:checkbox></w:sdtPr>` +
  `<w:sdtContent><w:r><w:t>${checked ? "☒" : "☐"}</w:t></w:r></w:sdtContent></w:sdt>`;

const formCheckbox = (checked: boolean): string =>
  [
    `<w:r><w:fldChar w:fldCharType="begin"><w:ffData><w:checkBox><w:default w:val="${checked ? 1 : 0}"/>`,
    "</w:checkBox></w:ffData></w:fldChar></w:r><w:r><w:instrText> FORMCHECKBOX </w:instrText></w:r>",
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
  ].join("");

const paragraphWith = (checkbox: string): string =>
  `<w:p>${checkbox}<w:r><w:t>出張を許可する</w:t></w:r></w:p>`;

// A real Word file with its body swapped, so only what is under test differs between runs.
const BODY_PATH = "word/document.xml";

const wordWith = async (
  folder: string,
  body: string,
  extraParts: Record<string, string> = {},
  bodyPath = BODY_PATH,
): Promise<string> => {
  const zip = await JSZip.loadAsync(await readFile(fixturePath("出張規程.docx")));
  const document = await zip.file("word/document.xml")?.async("string");
  if (document === undefined) throw new Error("出張規程.docx に本文がありません");
  const replaced = document
    .replace(/<w:body>[\s\S]*<\/w:body>/, `<w:body>${body}</w:body>`)
    .replace("<w:document ", `<w:document ${W14} `);
  zip.remove(BODY_PATH);
  zip.file(bodyPath, replaced);
  const packageRelationships = (await zip.file("_rels/.rels")?.async("string")) ?? "";
  zip.file(
    "_rels/.rels",
    packageRelationships.replace(`Target="${BODY_PATH}"`, `Target="${bodyPath}"`),
  );
  Object.entries(extraParts).forEach(([name, xml]) => zip.file(name, xml));
  const file = path.join(folder, `${Math.random().toString(16).slice(2)}.docx`);
  await writeFile(file, await zip.generateAsync({ type: "uint8array" }));
  return file;
};

const inFolder = async (use: (folder: string) => Promise<void>): Promise<void> => {
  const folder = await mkdtemp(path.join(tmpdir(), "tadashi-word-"));
  try {
    await use(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

const UNREADABLE_VALUES = [
  contentControl(true).replace('w14:val="1"', 'w14:val="off"'),
  formCheckbox(true).replace("</w:checkBox>", '<w:checked w:val="OFF"/></w:checkBox>'),
  contentControl(true)
    .replaceAll("w14:", "x:")
    .replace("<x:checkbox>", `<x:checkbox xmlns:x="${WORD_2010}">`)
    .replace('x:val="1"', 'x:val="o&#102;f"'),
  contentControl(true)
    .replace('w14:val="1"', 'w14:val="off"')
    .replace("</w14:checkbox>", "</w14:checkbox >"),
];

describe("readDocumentText on a Word file with checkboxes", () => {
  it("reads whether each kind of Word checkbox is ticked", () =>
    inFolder(async (folder) => {
      const read = async (checkbox: string): Promise<string> =>
        readDocumentText(await wordWith(folder, paragraphWith(checkbox)));
      assert.equal(await read(contentControl(true)), "☑出張を許可する");
      assert.equal(await read(contentControl(false)), "☐出張を許可する");
      assert.equal(await read(formCheckbox(true)), "☑出張を許可する");
      assert.equal(await read(formCheckbox(false)), "☐出張を許可する");
      const spelledFalse = formCheckbox(true).replace('w:val="1"', 'w:val="false"');
      assert.equal(await read(spelledFalse), "☐出張を許可する");
      // Word shows the current state when it differs from the default, and so does mammoth.
      const nowTicked = formCheckbox(false).replace(
        "</w:checkBox>",
        '<w:checked w:val="1"/></w:checkBox>',
      );
      assert.equal(await read(nowTicked), "☑出張を許可する");
      const nowClear = formCheckbox(true).replace(
        "</w:checkBox>",
        '<w:checked w:val="0"/></w:checkBox>',
      );
      assert.equal(await read(nowClear), "☐出張を許可する");
    }));

  it("stops at a checkbox value mammoth would read differently from Word, in any part", () =>
    inFolder(async (folder) => {
      const files = await Promise.all(
        UNREADABLE_VALUES.map((checkbox) => wordWith(folder, paragraphWith(checkbox))),
      );
      const footnote = `<w:footnotes xmlns:w="${MAIN}" ${W14}>${paragraphWith(UNREADABLE_VALUES[0] ?? "")}</w:footnotes>`;
      files.push(await wordWith(folder, paragraphWith(""), { "word/footnotes.xml": footnote }));
      const refusals = files.map((file) =>
        assert.rejects(
          readDocumentText(file),
          (error: unknown) =>
            error instanceof Error && error.message.includes(CHECKBOX_VALUE_MESSAGE),
        ),
      );
      await Promise.all(refusals);
    }));

  it("reads a merged Word table with each covered column counted", () =>
    inFolder(async (folder) => {
      const text = await readDocumentText(await wordWith(folder, MERGED_TABLE));
      assert.equal(text, "出張 | | ○\nA | | B\n| | C");
    }));
});

const refusesWith =
  (message: string) =>
  (error: unknown): boolean =>
    error instanceof Error && error.message.includes(message);
const HIDDEN_RUN = "<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>秘</w:t></w:r></w:p>";
const MOVED_BODY = "word/sub/body.xml";

describe("readDocumentText on the Word parts mammoth reads", () => {
  it("checks the body where the package relationships put it", () =>
    inFolder(async (folder) => {
      const moved = (body: string): Promise<string> => wordWith(folder, body, {}, MOVED_BODY);
      assert.equal(await readDocumentText(await moved(paragraphWith(""))), "出張を許可する");
      const hidden = await moved(paragraphWith("") + HIDDEN_RUN);
      await assert.rejects(readDocumentText(hidden), refusesWith(HIDDEN_TEXT_MESSAGE));
      const checkbox = await moved(paragraphWith(UNREADABLE_VALUES[0] ?? ""));
      await assert.rejects(readDocumentText(checkbox), refusesWith(CHECKBOX_VALUE_MESSAGE));
    }));

  it("refuses hidden text in a footnote", () =>
    inFolder(async (folder) => {
      const footnotes = `<w:footnotes xmlns:w="${MAIN}">${HIDDEN_RUN}</w:footnotes>`;
      const file = await wordWith(folder, paragraphWith(""), { "word/footnotes.xml": footnotes });
      await assert.rejects(readDocumentText(file), refusesWith(HIDDEN_TEXT_MESSAGE));
    }));

  it("refuses a REF field that mammoth would read as an unticked checkbox", () =>
    inFolder(async (folder) => {
      const reference = [
        '<w:r><w:fldChar w:fldCharType="begin"/></w:r>',
        "<w:r><w:instrText> REF FORMCHECKBOX1 </w:instrText></w:r>",
        '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>☒</w:t></w:r>',
        '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
      ].join("");
      const file = await wordWith(folder, paragraphWith(reference));
      const { value } = await mammoth.convertToHtml({ path: file });
      assert.match(value, /<input[^>]*type="checkbox"/);
      await assert.rejects(readDocumentText(file), refusesWith(CHECKBOX_VALUE_MESSAGE));
    }));
});
