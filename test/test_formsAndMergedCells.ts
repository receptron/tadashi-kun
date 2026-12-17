import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FORM_VALUES_MESSAGE, formProblem } from "../src/core/htmlForms.js";
import { TOO_MANY_MERGED_MESSAGE } from "../src/core/htmlTable.js";
import { htmlToText } from "../src/core/htmlText.js";

const table = (...rows: string[]): string =>
  `<table>${rows.map((cells) => `<tr>${cells}</tr>`).join("")}</table>`;

describe("htmlToText with merged cells", () => {
  it("counts every column a merged cell covers, so a mark keeps its column", () => {
    const merged = htmlToText(table('<td colspan="2">出張</td><td>○</td>'));
    assert.equal(merged, htmlToText(table("<td>出張</td><td></td><td>○</td>")));
    assert.notEqual(merged, htmlToText(table('<td colspan="2">出張</td><td></td><td>○</td>')));
    assert.equal(
      htmlToText(table('<td colspan="2">a</td>', "<td>b</td><td>c</td>")),
      "a | \\\nb | c \\",
    );
  });

  it("counts a cell reaching down from above in every row it covers", () => {
    const html = table(
      '<td rowspan="2">出張</td><td>○</td><td></td>',
      "<td></td><td>○</td>",
      "<td>研修</td><td>○</td>",
    );
    assert.equal(htmlToText(html), "出張 | ○ | \\\n| | ○ \\\n研修 | ○ \\");
    const moved = html.replace("<td></td><td>○</td>", "<td>○</td><td></td>");
    assert.equal(htmlToText(moved).split("\n")[1], "| ○ | \\");
  });

  it("keeps a column covered at the end of a row, and spans that cover the rest of the table", () => {
    assert.equal(
      htmlToText(table('<td>a</td><td rowspan="2">b</td>', "<td>c</td>")),
      "a | b \\\nc | \\",
    );
    const rest = table('<td rowspan="0">a</td><td>1</td>', "<td>2</td>", "<td>3</td>");
    assert.equal(htmlToText(rest), "a | 1 \\\n| 2 \\\n| 3 \\");
  });

  it("reads a span it cannot use as one column, and ignores spans of hidden cells", () => {
    ["0", "-2", "x", ""].forEach((span) =>
      assert.equal(htmlToText(table(`<td colspan="${span}">a</td><td>b</td>`)), "a | b \\", span),
    );
    const hidden = table('<td hidden rowspan="2">x</td><td>a</td>', "<td>b</td>");
    assert.equal(htmlToText(hidden), "a \\\nb \\");
  });

  it("keeps the grid of a nested table apart from the table around it", () => {
    const inner = table('<td rowspan="3">i</td><td>j</td>', "<td>k</td>");
    const html = table(`<td>a</td><td>${inner}</td><td>○</td>`, "<td>b</td><td></td><td>○</td>");
    assert.deepEqual(htmlToText(html).split("\n").at(-1), "b | | ○ \\");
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
    assert.equal(htmlToText(html), "a | x \\\n| 0 \\\n| 1 \\\n| 2 \\\n| 3 \\");
    const many = Array.from({ length: 65535 }, () => "<td>b</td>");
    const last = htmlToText(table('<td rowspan="0">a</td><td>x</td>', ...many))
      .split("\n")
      .at(-1);
    assert.equal(last, "| b \\");
  });

  it("stops a merged cell at the end of its thead, tbody or tfoot, with or without end tags", () => {
    const explicit =
      '<table><thead><tr><th rowspan="0">A</th></tr></thead><tbody><tr><td>B</td></tr></tbody></table>';
    assert.equal(htmlToText(explicit), "A \\\nB \\");
    const omitted = '<table><thead><tr><th rowspan="3">A<th>x<tbody><tr><td>B<td>y</table>';
    assert.equal(htmlToText(omitted), "A | x \\\nB | y \\");
    const bareAfter =
      '<table><thead><tr><th rowspan="0">A</th></tr></thead><tr><td>B</td></tr></table>';
    assert.equal(htmlToText(bareAfter), "A \\\nB \\");
    const bareBefore = '<table><tr><td rowspan="0">A<td>x</tr><tbody><tr><td>B<td>y</table>';
    assert.equal(htmlToText(bareBefore), "A | x \\\nB | y \\");
  });

  it("counts a hidden row as one the cell above covers", () => {
    ["hidden", 'aria-hidden="true"'].forEach((hide) => {
      const html = `<table><tr><td rowspan="2">A<td>B<tr ${hide}><td>C<tr><td>D<td>E</table>`;
      assert.equal(htmlToText(html), "A | B \\\nD | E \\", hide);
    });
  });

  it("keeps the columns of a merged cell whose end tag was left out", () => {
    const closed = htmlToText(table('<td colspan="2">A</td><th>B</th>'));
    assert.equal(closed, "A | | B \\");
    assert.equal(htmlToText('<table><tr><td colspan="2">A<th>B</tr></table>'), closed);
    const hiddenInside = '<table><tr><td colspan="2">A<th hidden>x</th><th>B</th></tr></table>';
    assert.equal(htmlToText(hiddenInside), closed);
  });
});

describe("htmlToText with a limit on merged cells", () => {
  it("counts wide spans in full, and stops when merged cells would add too many columns", () => {
    assert.equal(htmlToText(table('<td colspan="3">a</td><td>b</td>')), "a | | | b \\");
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
      "A | | B \\\n| | C \\",
    );
    const rows = Array.from({ length: 65534 }, () => "<td>b</td>");
    const lines = htmlToText(table('<td rowspan="70000">a</td>', ...rows)).split("\n");
    assert.deepEqual(lines.slice(-2), ["| b \\", "b \\"]);
  });

  it("reads a span only after ASCII spaces, as HTML does", () => {
    ["\u00a02", "\u30002"].forEach((span) => {
      assert.equal(htmlToText(table(`<td colspan="${span}">A<td>B`)), "A | B \\", span);
      assert.equal(
        htmlToText(table(`<td rowspan="${span}">A<td>B`, "<td>C")),
        "A | B \\\nC \\",
        span,
      );
    });
    assert.equal(htmlToText(table('<td colspan=" \t2">A<td>B')), "A | | B \\");
  });
});

describe("htmlToText and formProblem on tables a browser rebuilds", () => {
  const read = (html: string): [string, string | null] => [htmlToText(html), formProblem(html)];

  it("keeps a hidden cell hidden whatever it holds", () => {
    const html =
      "<table><tr><td hidden><svg><metadata><th>X</th></metadata></svg>秘密</td></tr></table>";
    assert.deepEqual(read(html), ["\\", null]);
  });

  it("finds a shown control that an element out of place does not hide", () => {
    [
      ["<table><tr><td>A</td></tr><div hidden><tr><td>B<input value=1></table>", "A \\\nB \\"],
      ["<table><tr><td>A</td><div hidden><td>B<input value=1></table>", "A | B \\"],
      ["<table><tr><td hidden>X<caption>Y<input value=1></caption></table>", "\\\nY"],
    ].forEach(([html, text]) => assert.deepEqual(read(html), [text, FORM_VALUES_MESSAGE], html));
  });

  it("ignores end tags a browser ignores", () => {
    [
      "<table><tr><td>A<template></tr>X</template></table>",
      "<table><tr><td>A<th hidden>B</td>X</table>",
    ].forEach((html) => assert.equal(htmlToText(html), "A \\", html));
  });

  it("counts merged cells in the rows and groups a browser makes", () => {
    assert.equal(
      htmlToText("<table><tr><td rowspan=0>A<td>B</tr></tbody><tr><td>C</table>"),
      "A | B \\\nC \\",
    );
    assert.equal(htmlToText("<table><td colspan=2>A<td>B</table>"), "A | | B \\");
    const inner = "<table><td rowspan=3>I</table>";
    assert.equal(
      htmlToText(`<table><tr><td>O${inner}</td></tr><tr><td>P<td>Q</table>`),
      "O [ I ] \\\nP | Q \\",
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
