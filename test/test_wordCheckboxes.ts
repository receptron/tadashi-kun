import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scanCheckboxes } from "../src/core/wordCheckboxes.js";

const hasUnreadableCheckbox = (xml: string): boolean => scanCheckboxes(xml).unreadable;

const MAIN = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WORD_2010 = "http://schemas.microsoft.com/office/word/2010/wordml";
const MARKUP = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const part = (body: string): string =>
  `<w:document xmlns:w="${MAIN}" xmlns:w14="${WORD_2010}"><w:body>${body}</w:body></w:document>`;
const box = (value: string): string =>
  `<w14:checkbox><w14:checked w14:val="${value}"/></w14:checkbox>`;
const legacy = (state: string): string => `<w:ffData><w:checkBox>${state}</w:checkBox></w:ffData>`;

describe("hasUnreadableCheckbox", () => {
  it("passes the values Word and mammoth read alike", () => {
    ["0", "1", "true", "false", "on"].forEach((value) => {
      assert.equal(hasUnreadableCheckbox(part(box(value))), false, value);
      assert.equal(hasUnreadableCheckbox(part(legacy(`<w:default w:val="${value}"/>`))), false);
    });
    assert.equal(hasUnreadableCheckbox(part(legacy("<w:checked/>"))), false);
    assert.equal(hasUnreadableCheckbox(part(box("&#48;"))), false);
  });

  it("finds any other value, however the name or the value is spelled", () => {
    [
      part(box("off")),
      part(box("OFF")),
      part(box("o&#102;f")),
      part(legacy('<w:checked w:val="off"/>')),
      part(legacy('<w:default w:val="no"/>')),
      part(box("off").replace("</w14:checkbox>", "</w14:checkbox >")),
      part(`<x:checkbox xmlns:x="${WORD_2010}"><x:checked x:val="off"/></x:checkbox>`),
      part(`<checkBox xmlns="${MAIN}"><w:checked w:val="off"/></checkBox>`),
      // A binding ends with its element, so the Word prefix is back for what follows.
      part(`<w:x xmlns:w="urn:other"/>${legacy('<w:checked w:val="off"/>')}`),
      // A prefix rebound to the Word namespace inside an element that bound it elsewhere.
      `<w:x xmlns:w="urn:other"><w:ffData xmlns:w="${MAIN}"><w:checkBox><w:checked w:val="off"/></w:checkBox></w:ffData></w:x>`,
    ].forEach((xml) => assert.equal(hasUnreadableCheckbox(xml), true, xml));
  });

  it("leaves values that are not a checkbox's state alone", () => {
    [
      part('<w:rStyle w:val="off"/>'),
      part('<w:checkBox/><w:rStyle w:val="off"/><w:checkBox></w:checkBox>'),
      part('<w:ffData><w:ddList><w:default w:val="2"/></w:ddList></w:ffData>'),
      part('<w14:checked w14:val="off"/>'),
      part('<w14:checkbox><w14:checked val="off" xmlns:o="urn:other" o:val="off"/></w14:checkbox>'),
      part('<w14:checkbox><w:checked w14:val="off"/></w14:checkbox>'),
      // The nearest binding wins: here w is no longer the Word namespace.
      part(
        '<w:ffData xmlns:w="urn:other"><w:checkBox><w:checked w:val="off"/></w:checkBox></w:ffData>',
      ),
    ].forEach((xml) => assert.equal(hasUnreadableCheckbox(xml), false, xml));
  });
});

const field = (instructions: string[], data = "", result = ""): string =>
  [
    `<w:r><w:fldChar w:fldCharType="begin">${data}</w:fldChar></w:r>`,
    ...instructions.map((text) => `<w:r><w:instrText>${text}</w:instrText></w:r>`),
    `<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${result}</w:t></w:r>`,
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
  ].join("");
const ticked = legacy('<w:default w:val="1"/>');

describe("hasUnreadableCheckbox on fields", () => {
  it("passes a FORMCHECKBOX field with its tick, however the instruction is split", () => {
    [
      field([" FORMCHECKBOX "], ticked),
      field([" FORM", "CHECKBOX "], ticked),
      field([" FORMCHECKBOX \\* MERGEFORMAT "], ticked),
      field(['HYPERLINK "FORMCHECKBOX"']),
      field([" REF Text1 "]),
      field([" REF Text1 "]) + field([" FORMCHECKBOX "], ticked),
    ].forEach((xml) => assert.equal(hasUnreadableCheckbox(part(xml)), false, xml));
  });

  it("finds a field mammoth would turn into a checkbox that Word does not show as one", () => {
    const nested = [
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>IF </w:instrText></w:r>',
      field([" FORMCHECKBOX "], ticked),
      '<w:r><w:instrText> 1 </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>',
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
    ].join("");
    [
      field([" REF FORMCHECKBOX1 "]),
      field([" REF FORM", "CHECKBOX1 "]),
      field([" REF FORMCHECKBOX1 "], ticked),
      field([" FORMCHECKBOX "]),
      nested,
      field([" FORMCHECKBOX "], ticked, "☒"),
      `<w:del w:id="1" w:author="a">${field([" FORMCHECKBOX "], ticked)}</w:del>`,
      // mammoth skips the deleted field, so the outer instruction reads REF FORMCHECKBOX1.
      [
        '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> REF FORM</w:instrText></w:r>',
        `<w:del w:id="2" w:author="a">${field([" PAGE "])}</w:del>`,
        '<w:r><w:instrText>CHECKBOX1 </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>',
      ].join(""),
      `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice>${box("1")}</mc:Choice></mc:AlternateContent>`,
      // Word picks the ticked choice, mammoth the clear fallback.
      [
        `<w:sdt><w:sdtPr><w14:checkbox><mc:AlternateContent xmlns:mc="${MARKUP}">`,
        '<mc:Choice Requires="w14"><w14:checked w14:val="1"/></mc:Choice>',
        '<mc:Fallback><w14:checked w14:val="0"/></mc:Fallback>',
        "</mc:AlternateContent></w14:checkbox></w:sdtPr><w:sdtContent/></w:sdt>",
      ].join(""),
    ].forEach((xml) => assert.equal(hasUnreadableCheckbox(part(xml)), true, xml));
  });

  it("reads field parts only in the Word namespace", () => {
    const other = '<x:instrText xmlns:x="urn:other"> REF FORMCHECKBOX1 </x:instrText>';
    const xml = part(
      `<w:r><w:fldChar w:fldCharType="begin"/></w:r>${other}<w:r><w:fldChar w:fldCharType="end"/></w:r>`,
    );
    assert.equal(hasUnreadableCheckbox(xml), false);
  });
});

describe("scanCheckboxes tally", () => {
  it("counts each box as mammoth will draw it", () => {
    const content = (value: string): string =>
      `<w:sdt><w:sdtPr>${box(value)}</w:sdtPr><w:sdtContent/></w:sdt>`;
    const xml = part(
      [
        content("1"),
        content("0"),
        field([" FORMCHECKBOX "], ticked),
        field([" FORMCHECKBOX "], legacy('<w:default w:val="1"/><w:checked w:val="0"/>')),
        field([" FORMCHECKBOX "], legacy("<w:checked/>")),
      ].join(""),
    );
    assert.deepEqual(scanCheckboxes(xml), { unreadable: false, tally: { ticked: 3, clear: 2 } });
  });
});
