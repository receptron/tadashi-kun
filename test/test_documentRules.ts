import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
  filledFieldNames,
  filledFieldsMessage,
  freeTextContents,
  joinWrappedLines,
} from "../src/core/pdfText.js";
import { splitArticles } from "../src/core/articles.js";
import { detectCandidates } from "../src/core/detect.js";
import { htmlToText } from "../src/core/htmlText.js";
import { FORM_VALUES_MESSAGE, formProblem } from "../src/core/htmlForms.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { hasStyledScript, STYLED_SCRIPT_MESSAGE } from "../src/core/wordStyles.js";

describe("filledFieldNames", () => {
  it("names fields with a value, and skips empty, unset and unchecked ones", () => {
    const fields = [
      { name: "Limit", type: "text", value: "100" },
      { name: "Note", type: "text", value: "" },
      { name: "Agree", type: "checkbox", value: "Off" },
      { name: "Sign", type: "signature", value: null },
      { name: "Choice", type: "radiobutton", value: "Yes" },
    ];
    assert.deepEqual(filledFieldNames(fields), ["Limit", "Choice"]);
    const typedOff = [
      { name: "Access", type: "text", value: "Off" },
      { name: "Pick", type: "listbox", value: "Off" },
      { name: "Radio", type: "radiobutton", value: "Off" },
    ];
    assert.deepEqual(filledFieldNames(typedOff), ["Access", "Pick"]);
    assert.deepEqual(filledFieldNames([]), []);
    assert.match(filledFieldsMessage(["Limit"]), /入力欄（Limit）.*平らにした/);
  });
});

describe("freeTextContents", () => {
  it("returns the text of a text box, and nothing for other annotations", () => {
    assert.equal(freeTextContents({ subtype: "FreeText", contentsObj: { str: "Off" } }), "Off");
    assert.equal(freeTextContents({ subtype: "FreeText", contentsObj: { str: "  " } }), null);
    assert.equal(freeTextContents({ subtype: "Text", contentsObj: { str: "note" } }), null);
    assert.equal(freeTextContents({ subtype: "FreeText" }), null);
    assert.equal(freeTextContents(null), null);
    assert.equal(freeTextContents("FreeText"), null);
  });
});

describe("htmlToText table cells", () => {
  it("counts visible cells only, and writes a table in a cell on that cell's line", () => {
    assert.equal(
      htmlToText("<table><tr><td>a</td><td hidden>b</td><td>c</td></tr></table>"),
      "a | c",
    );
    assert.equal(htmlToText("<table><tr><td>a</td><td></td></tr></table>"), "a |");
    assert.equal(htmlToText("<table><tr><td hidden>x</td><td>b</td></tr></table>"), "b");
    // Outside a table a browser drops the cell tags, so the page itself shows "ab".
    assert.equal(htmlToText("<td>a</td><td>b</td>"), "ab");
    const twoRows = "<table><tr><td>x</td></tr><tr><td>y</td></tr></table>";
    assert.equal(
      htmlToText(`<table><tr><td>a</td><td>${twoRows}</td><td>○</td></tr></table>`),
      "a | [ x / y ] | ○",
    );
    const nested = "<table><tr><td>x</td><td>y</td></tr></table>";
    assert.equal(
      htmlToText(`<table><tr><td>a</td><td><p>b</p>${nested}</td></tr></table>`),
      "a | b [ x | y ]",
    );
  });

  it("escapes text in a cell that could pass for a separator, and / only in a table in a cell", () => {
    assert.equal(htmlToText("<table><tr><td>a|b [c] \\ d/e</table>"), "a\\|b \\[c\\] \\\\ d/e");
    assert.equal(htmlToText("<p>a|b [c] d/e</p>"), "a|b [c] d/e");
    const inner = (x: string, y: string): string =>
      `<table><tr><td>旅費<td><table><tr><td>${x}<tr><td>${y}</table><td>☑</table>`;
    assert.equal(htmlToText(inner("X", "Y / Z")), "旅費 | [ X / Y \\/ Z ] | ☑");
    assert.notEqual(htmlToText(inner("X / Y", "Z")), htmlToText(inner("X", "Y / Z")));
    assert.equal(htmlToText(inner("a\\|[]/b", "Y")), "旅費 | [ a\\\\\\|\\[\\]\\/b / Y ] | ☑");
  });

  it("counts only shown rows of a table in a cell", () => {
    const outer = (rows: string): string =>
      htmlToText(`<table><tr><td>O<td><table>${rows}<tr><td>T</table><td>☑</table>`);
    ["<template><tr><td>X</td></tr></template>", "<tr hidden><td>X</td></tr>"].forEach((hidden) =>
      assert.equal(outer(hidden), "O | [ T ] | ☑", hidden),
    );
  });

  it("starts a cell's later paragraph under its own column, once however its blocks nest", () => {
    const cells = (middle: string): string => `<table><tr><td>A<td><p>B</p>${middle}<td>D</table>`;
    assert.equal(htmlToText(cells("<div><p>C</p></div>")), "A | B\n| C | D");
    assert.equal(htmlToText(cells("<p><sup></sup></p><p>C</p>")), "A | B\n| C | D");
    const first = "<table><tr><td><p>B</p><div><p>C</p></div><td>D</table>";
    assert.equal(htmlToText(first), "B\nC | D");
    assert.equal(htmlToText(cells("<div><span hidden>X</span></div><p>C</p>")), "A | B\n| C | D");
    assert.equal(
      htmlToText("<table><tr><td>a</td><td><p>b</p><p>c</p></td></tr></table>"),
      "a | b\n| c",
    );
    assert.equal(
      htmlToText("<table><tr><td colspan=2>A<td><p>B</p><p>☑</p></table>"),
      "A | | B\n| | ☑",
    );
    assert.equal(
      htmlToText("<table><tr><td><p>a</p><p>b</p></td><td>c</td></tr></table>"),
      "a\nb | c",
    );
  });
});

describe("hasStyledScript", () => {
  it("finds superscript or subscript set anywhere in the styles, and nothing else", () => {
    const raise = '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>';
    assert.equal(hasStyledScript(`<w:style w:type="character">${raise}</w:style>`), true);
    assert.equal(
      hasStyledScript("<w:docDefaults><w:vertAlign w:val='subscript'/></w:docDefaults>"),
      true,
    );
    assert.equal(hasStyledScript('<w:vertAlign w:val="baseline"/><w:b/>'), false);
    assert.equal(hasStyledScript(""), false);
    assert.match(STYLED_SCRIPT_MESSAGE, /スタイル.*直接/);
  });
});

describe("formProblem", () => {
  it("finds form controls holding a value, and skips buttons, hidden fields and empty boxes", () => {
    assert.equal(formProblem('<p>上限<input readonly value="100">円</p>'), FORM_VALUES_MESSAGE);
    assert.equal(formProblem("<select><option>許可</option></select>"), FORM_VALUES_MESSAGE);
    assert.equal(formProblem('<INPUT TYPE="checkbox" CHECKED>'), FORM_VALUES_MESSAGE);
    assert.equal(
      formProblem('<input type="hidden" value="x"><input type="submit" value="送信">'),
      null,
    );
    assert.equal(formProblem('<input type="text" value=""><input>'), null);
    assert.equal(formProblem("<p>第1条 A</p>"), null);
    assert.match(FORM_VALUES_MESSAGE, /本文の文字/);
  });
});

describe("readDocumentText on a web page with form values", () => {
  it("refuses a saved value in an input or a select, and reads the page without one", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "tadashi-form-"));
    try {
      const page = path.join(folder, "規程.html");
      await writeFile(page, '<p>第1条 上限<input readonly value="100">円</p>');
      await assert.rejects(readDocumentText(page), /入力欄や選択欄/);
      await writeFile(page, "<p>第1条 区分は<select><option>許可</option></select>とする。</p>");
      await assert.rejects(readDocumentText(page), /入力欄や選択欄/);
      await writeFile(page, '<p>第1条 <input type="checkbox">許可する。</p>');
      assert.equal(await readDocumentText(page), "第1条 許可する。");
      await writeFile(page, "<p>第1条 上限は100円とする。</p>");
      assert.equal(await readDocumentText(page), "第1条 上限は100円とする。");
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("joinWrappedLines with circled numbers", () => {
  it("joins a line that starts with a circled number, so a wrapped reference keeps its sentence", () => {
    const long = "① 申請はこの様式で行い、上長が内容を確かめてから総務部に回す";
    assert.equal(joinWrappedLines(`${long}\n② 承認する`), `${long}② 承認する`);
    const short = "① 申請する。";
    assert.equal(joinWrappedLines(`${long}。\n${short}`), `${long}。\n${short}`);
    ["①を使用しない。", "①、②を使用しない。", "①及び②を使用しない。", "① を使用しない。"].forEach(
      (next) => {
        const wrapped = joinWrappedLines(`第1条 社員は全員、別紙の様式\n${next}`);
        assert.equal(wrapped.split("\n").length, 1, wrapped);
        const kinds = detectCandidates(splitArticles(wrapped), () => []).map((c) => c.kind);
        assert.ok(kinds.includes("negation_scope"), wrapped);
      },
    );
  });
});
