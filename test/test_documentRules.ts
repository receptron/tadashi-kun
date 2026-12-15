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
import { FORM_VALUES_MESSAGE, hasFormValues } from "../src/core/htmlForms.js";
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
  it("counts visible cells only, and keeps rows of nested tables apart", () => {
    assert.equal(
      htmlToText("<table><tr><td>a</td><td hidden>b</td><td>c</td></tr></table>"),
      "a | c",
    );
    assert.equal(htmlToText("<table><tr><td>a</td><td></td></tr></table>"), "a |");
    assert.equal(htmlToText("<table><tr><td hidden>x</td><td>b</td></tr></table>"), "b");
    assert.equal(htmlToText("<td>a</td><td>b</td>"), "a b");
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

describe("hasFormValues", () => {
  it("finds form controls holding a value, and skips buttons, hidden fields and empty boxes", () => {
    assert.equal(hasFormValues('<p>上限<input readonly value="100">円</p>'), true);
    assert.equal(hasFormValues("<select><option>許可</option></select>"), true);
    assert.equal(hasFormValues('<INPUT TYPE="checkbox" CHECKED>'), true);
    assert.equal(
      hasFormValues('<input type="hidden" value="x"><input type="submit" value="送信">'),
      false,
    );
    assert.equal(hasFormValues('<input type="text" value=""><input>'), false);
    assert.equal(hasFormValues("<p>第1条 A</p>"), false);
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
      await writeFile(page, "<p>第1条 上限は100円とする。</p>");
      assert.equal(await readDocumentText(page), "第1条 上限は100円とする。");
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("joinWrappedLines with circled numbers", () => {
  it("keeps each circled item on its own line", () => {
    const long = "① 申請はこの様式で行い、上長が内容を確かめてから総務部に回す";
    assert.equal(joinWrappedLines(`${long}\n② 承認する`), `${long}\n② 承認する`);
    assert.equal(joinWrappedLines(`${long}\n⑳ 終える`), `${long}\n⑳ 終える`);
    const prose = "申請はこの様式で行い、上長が内容を確かめてから総務部に回す";
    assert.equal(joinWrappedLines(`${prose}\n① 申請する`), `${prose}\n① 申請する`);
    assert.equal(joinWrappedLines(`${prose}\n①申請する`), `${prose}\n①申請する`);
    assert.equal(joinWrappedLines(`${prose}\n①を使用しない。`), `${prose}①を使用しない。`);
    assert.equal(joinWrappedLines(`${prose}\n①には記入しない。`), `${prose}①には記入しない。`);
    const wrapped = joinWrappedLines("第1条 社員は全員、別紙の様式\n①を使用しない。");
    const kinds = detectCandidates(splitArticles(wrapped), () => []).map((c) => c.kind);
    assert.ok(kinds.includes("negation_scope"), wrapped);
  });
});
