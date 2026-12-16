import assert from "node:assert/strict";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import { CHECKBOX_VALUE_MESSAGE } from "../src/core/wordCheckboxes.js";
import { readDocumentText } from "../src/node/readDocument.js";
import {
  inFolder,
  MAIN,
  paragraphWith,
  refusesWith,
  W14,
  WORD_2010,
  wordWith,
} from "./wordFiles.js";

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

const fieldOf = (instructions: string[], data = "", result = ""): string =>
  [
    `<w:r><w:fldChar w:fldCharType="begin">${data}</w:fldChar></w:r>`,
    ...instructions.map((text) => `<w:r><w:instrText>${text}</w:instrText></w:r>`),
    `<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${result}</w:t></w:r>`,
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
  ].join("");
const DELETED_PAGE_FIELD = [
  '<w:del w:id="1" w:author="a"><w:r><w:fldChar w:fldCharType="begin"/></w:r>',
  "<w:r><w:delInstrText> PAGE </w:delInstrText></w:r>",
  '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:del>',
].join("");
const TICKED_DATA = '<w:ffData><w:checkBox><w:default w:val="1"/></w:checkBox></w:ffData>';

// Each is a box one of the two shows and the other does not, or shows with another tick.
const MISREAD_CHECKBOXES = [
  fieldOf([" REF FORMCHE", "CKBOX1 "]),
  fieldOf([" REF FORMCHECKB&#79;X1 "]),
  [
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> REF FORM</w:instrText></w:r>',
    DELETED_PAGE_FIELD,
    '<w:r><w:instrText>CHECKBOX1 </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>',
  ].join(""),
  formCheckbox(true).replace(" FORMCHECKBOX ", " FormCheckBox "),
  fieldOf([" FORMCHECKBOX "], TICKED_DATA.replace('w:val="1"', 'w:val="0"'), "☒"),
  `<w:del w:id="2" w:author="a">${formCheckbox(true)}</w:del>`,
  // A box the scan reads as ticked, but mammoth finds no state where it looks and draws it clear.
  formCheckbox(true)
    .replace("<w:ffData>", '<x:wrap xmlns:x="urn:other"><w:ffData>')
    .replace("</w:ffData>", "</w:ffData></x:wrap>"),
];

const rowDeletedWith = (checkbox: string): string =>
  `<w:tbl><w:tr><w:trPr><w:del w:id="3" w:author="a"/></w:trPr><w:tc><w:p>${checkbox}</w:p></w:tc></w:tr></w:tbl>${paragraphWith("")}`;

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

describe("readDocumentText on Word checkboxes Word and mammoth read apart", () => {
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

  it("refuses every checkbox shape Word and mammoth could read apart", () =>
    inFolder(async (folder) => {
      const files = await Promise.all(
        MISREAD_CHECKBOXES.map((checkbox) => wordWith(folder, paragraphWith(checkbox))),
      );
      files.push(await wordWith(folder, rowDeletedWith(formCheckbox(true))));
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(CHECKBOX_VALUE_MESSAGE)),
        ),
      );
    }));

  it("reads a checkbox field written with a switch after its name", () =>
    inFolder(async (folder) => {
      const withSwitch = formCheckbox(true).replace(
        " FORMCHECKBOX ",
        " FORMCHECKBOX \\* MERGEFORMAT ",
      );
      const file = await wordWith(folder, paragraphWith(withSwitch));
      assert.equal(await readDocumentText(file), "☑出張を許可する");
    }));
});
