import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FORM_VALUES_MESSAGE, formProblem } from "../src/core/htmlForms.js";
import { htmlToText } from "../src/core/htmlText.js";

// Each page read with end tags left out must read as it does with them written.
const sameAsWritten = (omitted: string, written: string): void => {
  assert.equal(htmlToText(omitted), htmlToText(written), omitted);
  assert.equal(formProblem(omitted), formProblem(written), omitted);
};

describe("htmlToText and formProblem on tables written with end tags left out", () => {
  it("ends a hidden cell when the next cell opens, so what follows is read and checked", () => {
    const omitted = "<p>規程</p><table><tr><td hidden>A<th>許可<input value=100></th></tr></table>";
    sameAsWritten(omitted, omitted.replace("A<th>", "A</td><th>"));
    assert.equal(htmlToText(omitted), "規程\n許可 \\");
    assert.equal(formProblem(omitted), FORM_VALUES_MESSAGE);
  });

  it("ends a cell even when a paragraph inside it is still open", () => {
    sameAsWritten("<table><tr><td><p>A<td>B</table>", "<table><tr><td><p>A</p></td><td>B</table>");
    assert.equal(htmlToText("<table><tr><td><p>A<td>B</table>"), "A | B \\");
  });

  it("ends the open row and group when the next group opens", () => {
    sameAsWritten(
      "<table><thead><tr><th colspan=2>A<tbody><tr><td>B<td>C</table>",
      "<table><thead><tr><th colspan=2>A</th></tr></thead><tbody><tr><td>B<td>C</table>",
    );
    sameAsWritten(
      "<table><thead><tr><th>A<th rowspan=2>B<tr><th>C<tbody><tr><td>D</table>",
      "<table><thead><tr><th>A<th rowspan=2>B</th></tr><tr><th>C</th></tr></thead><tbody><tr><td>D</table>",
    );
    const hiddenGroup = "<table><tbody hidden><tr><td>x<tbody><tr><td>y<input value=1></table>";
    sameAsWritten(hiddenGroup, hiddenGroup.replace("x<tbody>", "x</td></tr></tbody><tbody>"));
    assert.equal(htmlToText(hiddenGroup), "y \\");
  });

  it("ends nothing outside a table, or from inside a template", () => {
    assert.equal(htmlToText("<td><div hidden><td>x</td></div>"), "");
    const template = "<table><tr><td>A<template><td>x</td></template>B</td></tr></table>";
    assert.equal(htmlToText(template), "AB \\");
  });

  it("does not put the next row inside an element left between rows", () => {
    assert.equal(htmlToText("<table><tr><div hidden>A<tr><td>B</table>"), "\\\nB \\");
  });

  it("keeps the cells of a table nested in a cell inside brackets", () => {
    const nested = "<table><tr><td>A<table><tr><td>x<td>y</table><td>B</table>";
    assert.equal(htmlToText(nested), "A [ x | y ] | B \\");
  });
});

describe("htmlToText with rows outside the table they sit in", () => {
  it("keeps the rows of a template out of the table around it", () => {
    const plain = "<table><tr><td rowspan=2>A<td>B</tr><tr><td>C</td></tr></table>";
    const withTemplate = plain.replace(
      "</tr><tr>",
      "</tr><template><tr><td>X</td></tr></template><tr>",
    );
    assert.equal(htmlToText(withTemplate), htmlToText(plain));
    assert.equal(htmlToText(plain), "A | B \\\n| C \\");
  });

  it("starts a new row group for rows after an empty tbody, as a browser does", () => {
    const html = "<table><tr><td rowspan=2>A<td>B</tr><tbody></tbody><tr><td>C</td></tr></table>";
    assert.equal(htmlToText(html), "A | B \\\nC \\");
  });

  it("stops a merged cell at the end of a tfoot", () => {
    const html =
      '<table><tfoot><tr><td rowspan="0">A</td><td>x</td></tr></tfoot><tr><td>B</td><td>y</td></tr></table>';
    assert.equal(htmlToText(html), "A | x \\\nB | y \\");
    const twoRows = '<table><tfoot><tr><td rowspan="0">A<td>x<tr><td>y</tfoot></table>';
    assert.equal(htmlToText(twoRows), "A | x \\\n| y \\");
  });
});

describe("htmlToText on a table nested in a cell", () => {
  it("keeps a row of empty cells apart, on its own line or between brackets", () => {
    [
      "<table><tr><td colspan=2><tr><td>○<td>Z</table>",
      "<table><tr><td><td><tr><td>○<td>Z</table>",
    ].forEach((table) => {
      assert.equal(htmlToText(table), "| \\\n○ | Z \\", table);
      assert.equal(
        htmlToText(`<table><tr><td>${table}</td></tr></table>`),
        "[ | / ○ | Z ] \\",
        table,
      );
    });
  });
});
