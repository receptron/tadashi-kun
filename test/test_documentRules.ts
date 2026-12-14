import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { filledFieldNames, filledFieldsMessage, freeTextContents } from "../src/core/pdfText.js";
import { scriptStyleMappings } from "../src/core/wordStyles.js";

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

describe("scriptStyleMappings", () => {
  it("maps character styles that raise or lower text, and nothing else", () => {
    const styles = [
      '<w:style w:type="character" w:styleId="E"><w:name w:val="Exponent"/>',
      '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>',
      '<w:style w:type="character" w:styleId="L"><w:name w:val="Lower"/>',
      '<w:rPr><w:vertAlign w:val="subscript"/></w:rPr></w:style>',
      '<w:style w:type="character" w:styleId="B"><w:name w:val="Bold"/><w:rPr><w:b/></w:rPr></w:style>',
      '<w:style w:type="paragraph" w:styleId="P"><w:name w:val="Para"/>',
      '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>',
    ].join("");
    assert.deepEqual(scriptStyleMappings(styles), [
      "r[style-name='Exponent'] => sup",
      "r[style-name='Lower'] => sub",
    ]);
    assert.deepEqual(scriptStyleMappings(""), []);
  });
});
