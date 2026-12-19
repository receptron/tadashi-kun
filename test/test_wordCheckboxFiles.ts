import assert from "node:assert/strict";
import {
  ALTERNATE_FIELD_MESSAGE,
  ALTERNATE_STRUCTURE_MESSAGE,
  CELL_LAYOUT_MESSAGE,
  CHECKBOX_VALUE_MESSAGE,
  CONTENT_CONTROL_SHAPE_MESSAGE,
  FIELD_SHAPE_MESSAGE,
  NOTE_REFERENCE_MESSAGE,
  SHIFTED_ROW_MESSAGE,
} from "../src/core/wordMessages.js";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import { CDATA_MESSAGE } from "../src/node/readDocument.js";
import { LONG_NAMESPACE_MESSAGE } from "../src/node/wordParts.js";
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

const MC_NAMESPACE = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const choiceOrFallback = (choice: string, fallback: string): string =>
  `<mc:AlternateContent xmlns:mc="${MC_NAMESPACE}"><mc:Choice Requires="w14">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
const NOTES_RELATIONSHIPS = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
  '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>',
  "</Relationships>",
].join("");
const footnotes = (...notes: string[]): string =>
  `<w:footnotes xmlns:w="${MAIN}" ${W14}>${notes.map((note, index) => `<w:footnote w:id="${index + 1}"><w:p>${note}</w:p></w:footnote>`).join("")}</w:footnotes>`;
const reference = (id: number): string => `<w:r><w:footnoteReference w:id="${id}"/></w:r>`;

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
  // Word shows nothing for the wrapped data; mammoth draws a clear box from its default.
  formCheckbox(false)
    .replace("<w:ffData>", '<x:wrap xmlns:x="urn:other"><w:ffData>')
    .replace("</w:ffData>", "</w:ffData></x:wrap>"),
  formCheckbox(true).replace(" FORMCHECKBOX ", " FORMCHECKBOX \\* MERGEFORMAT OTHER "),
  // A symbol in the shown result: mammoth writes it beside the box it draws.
  formCheckbox(false).replace(
    '<w:r><w:fldChar w:fldCharType="end"/>',
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:sym w:font="Wingdings" w:char="F0FE"/></w:r><w:r><w:fldChar w:fldCharType="end"/>',
  ),
  // A box inside another field's instruction is part of that instruction in Word.
  [
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> IF </w:instrText></w:r>',
    formCheckbox(false),
    fieldOf([" PAGE "], "", "1"),
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>N</w:t></w:r>',
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
  ].join(""),
  [
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> IF </w:instrText></w:r>',
    contentControl(false),
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>N</w:t></w:r>',
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
  ].join(""),
  `<w:moveFrom w:id="4" w:author="a">${contentControl(true)}</w:moveFrom>`,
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

  it("keeps a cell merged down from a header row in its column", () =>
    inFolder(async (folder) => {
      const table = [
        "<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>",
        `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cell("A", '<w:vMerge w:val="restart"/>')}${cell("B")}</w:tr>`,
        `<w:tr>${cell("", "<w:vMerge/>")}${cell("○")}</w:tr>`,
        "</w:tbl>",
      ].join("");
      assert.equal(await readDocumentText(await wordWith(folder, table)), "A | B\n| ○");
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
      assert.match(CHECKBOX_VALUE_MESSAGE, /参照の欄は普通の文字に直して/);
    }));

  it("refuses every checkbox shape Word and mammoth could read apart", () =>
    inFolder(async (folder) => {
      const files = await Promise.all(
        MISREAD_CHECKBOXES.map((checkbox) => wordWith(folder, paragraphWith(checkbox))),
      );
      files.push(await wordWith(folder, rowDeletedWith(formCheckbox(true))));
      files.push(await wordWith(folder, rowDeletedWith(contentControl(false))));
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(CHECKBOX_VALUE_MESSAGE)),
        ),
      );
    }));

  it("refuses a REF to a checkbox whose instruction is split across runs", () =>
    inFolder(async (folder) => {
      const split = fieldOf([" REF FORMCHE", "CKBOX1 "], "", "☒");
      const file = await wordWith(folder, paragraphWith(split));
      await assert.rejects(readDocumentText(file), refusesWith(CHECKBOX_VALUE_MESSAGE));
    }));

  it("reads a ticked box beside a deleted field it does not belong to", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, paragraphWith(DELETED_PAGE_FIELD + formCheckbox(true)));
      assert.equal(await readDocumentText(file), "☑出張を許可する");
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

const ALTERNATE = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const alternate = (choice: string, fallback: string): string =>
  `<mc:AlternateContent xmlns:mc="${ALTERNATE}"><mc:Choice Requires="w14">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;

describe("readDocumentText on Word shapes it cannot be sure Word reads alike", () => {
  it("says a field sits in alternate content, not that a checkbox is wrong", () =>
    inFolder(async (folder) => {
      const page = fieldOf([" PAGE "], "", "1");
      const bodies = [
        alternate("<w:r><w:t>OK</w:t></w:r>", fieldOf([" REF FORMCHECKBOX1 "], "", "☒")),
        alternate(page, page),
      ];
      const files = await Promise.all(bodies.map((body) => wordWith(folder, paragraphWith(body))));
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(ALTERNATE_FIELD_MESSAGE)),
        ),
      );
    }));

  it("refuses CDATA, which mammoth drops and Word reads", () =>
    inFolder(async (folder) => {
      const instruction = "<w:r><w:instrText><![CDATA[X]]></w:instrText></w:r>";
      const file = await wordWith(folder, paragraphWith(instruction));
      await assert.rejects(readDocumentText(file), refusesWith(CDATA_MESSAGE));
    }));

  it("refuses a row starting after its first column, with or without merged cells", () =>
    inFolder(async (folder) => {
      const shifted = `<w:tr><w:trPr><w:gridBefore w:val="1"/></w:trPr><w:tc><w:p>${contentControl(true)}</w:p></w:tc></w:tr>`;
      const tables = [
        `<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid><w:tr>${cell("許可")}${cell("禁止")}</w:tr>${shifted}</w:tbl>`,
        [
          "<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid>",
          `<w:tr>${cell("A")}${cell("B", '<w:vMerge w:val="restart"/>')}${cell("C")}</w:tr>`,
          `<w:tr><w:trPr><w:gridBefore w:val="1"/></w:trPr>${cell("", "<w:vMerge/>")}${cell("○")}</w:tr>`,
          "</w:tbl>",
        ].join(""),
      ];
      const files = await Promise.all(tables.map((table) => wordWith(folder, table)));
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(SHIFTED_ROW_MESSAGE)),
        ),
      );
    }));
});

describe("readDocumentText on what Word shows beside a box", () => {
  it("refuses a mark or words beside a box that mammoth would print next to it", () =>
    inFolder(async (folder) => {
      const beforeEnd = formCheckbox(true).replace(
        '<w:r><w:fldChar w:fldCharType="end"/>',
        '<w:r><w:t>☐</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/>',
      );
      const secondRun = contentControl(true).replace(
        "</w:sdtContent>",
        "<w:r><w:t>☐</w:t></w:r></w:sdtContent>",
      );
      const words = contentControl(true).replace("☒", "許可しない");
      const files = await Promise.all(
        [beforeEnd, secondRun, words].map((body) =>
          wordWith(folder, paragraphWith(`${body}出張を許可する`)),
        ),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(CHECKBOX_VALUE_MESSAGE)),
        ),
      );
    }));

  it("counts a box mammoth never draws, so the comparison stops the read", () =>
    inFolder(async (folder) => {
      // mammoth shows only the notes the body refers to; note 2 is never referred to.
      const body = `<w:p>${formCheckbox(true)}${reference(1)}</w:p>`;
      const file = await wordWith(folder, body, {
        "word/footnotes.xml": footnotes(contentControl(false), contentControl(true)),
        "word/_rels/document.xml.rels": NOTES_RELATIONSHIPS,
      });
      await assert.rejects(readDocumentText(file), refusesWith(CHECKBOX_VALUE_MESSAGE));
    }));
});

describe("readDocumentText on field parts Word and mammoth place differently", () => {
  it("refuses an instruction in a box's result, which Word shows as text", () =>
    inFolder(async (folder) => {
      const shown = formCheckbox(true).replace(
        '<w:r><w:fldChar w:fldCharType="end"/>',
        '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:instrText xml:space="preserve">禁止</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/>',
      );
      const file = await wordWith(folder, paragraphWith(shown));
      await assert.rejects(readDocumentText(file), refusesWith(FIELD_SHAPE_MESSAGE));
    }));

  it("refuses a field part tucked in a run's properties before the count is compared", () =>
    inFolder(async (folder) => {
      const body = fieldOf([" REF FORM", "CHECKBOX1 "], "", "禁止").replace(
        "<w:r><w:instrText>CHECKBOX1 </w:instrText></w:r>",
        "<w:r><w:rPr><w:r><w:instrText>X</w:instrText></w:r></w:rPr></w:r><w:r><w:instrText>CHECKBOX1 </w:instrText></w:r>",
      );
      const file = await wordWith(folder, paragraphWith(body));
      await assert.rejects(readDocumentText(file), refusesWith(FIELD_SHAPE_MESSAGE));
    }));

  it("refuses a namespace declared longer than real documents write, in any part", () =>
    inFolder(async (folder) => {
      const long = `urn:${"x".repeat(600)}`;
      const files = await Promise.all([
        wordWith(folder, `<w:p xmlns:z="${long}"><w:r><w:t>A</w:t></w:r></w:p>`),
        wordWith(folder, paragraphWith(""), { "word/extra.xml": `<z:a xmlns:z="${long}"/>` }),
        wordWith(folder, paragraphWith(""), { "word/extra.XML": `<z:a xmlns:z="${long}"/>` }),
        wordWith(folder, paragraphWith(""), {
          "word/_rels/extra.rels": `<z:a xmlns:z="${long}"/>`,
        }),
        wordWith(
          folder,
          `<w:p xmlns:z="${long}"><w:r><w:t>A</w:t></w:r></w:p>`,
          {},
          "word/sub/body.wml",
        ),
      ]);
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(LONG_NAMESPACE_MESSAGE)),
        ),
      );
    }));

  it("keeps text that only looks like a namespace declaration as text", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, paragraphWith('<w:r><w:t>xmlns="</w:t></w:r>'));
      assert.match(await readDocumentText(file), /xmlns="/);
    }));
});

describe("readDocumentText on cells mammoth would put in another column", () => {
  const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";

  it("refuses a zero span, and a span in alternate content, rather than moving a tick", () =>
    inFolder(async (folder) => {
      const zeroSpan = [
        "<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>",
        `<w:tr>${cell("許可", '<w:gridSpan w:val="0"/><w:vMerge w:val="restart"/>')}${cell("禁止")}</w:tr>`,
        `<w:tr>${cell("", "<w:vMerge/>")}<w:tc><w:p>${contentControl(true)}</w:p></w:tc></w:tr>`,
        "</w:tbl>",
      ].join("");
      const alternateSpan = [
        "<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid>",
        `<w:tr>${cell("項目")}${cell("許可")}${cell("禁止")}</w:tr>`,
        `<w:tr>${cell("出張", `<mc:AlternateContent xmlns:mc="${MC}"><mc:Choice Requires="w14"><w:gridSpan w:val="2"/></mc:Choice><mc:Fallback/></mc:AlternateContent>`)}`,
        `<w:tc><w:p>${contentControl(true)}</w:p></w:tc></w:tr>`,
        "</w:tbl>",
      ].join("");
      const files = await Promise.all(
        [zeroSpan, alternateSpan].map((table) => wordWith(folder, table)),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(CELL_LAYOUT_MESSAGE)),
        ),
      );
    }));

  it("still reads the same table written with a plain span of one", () =>
    inFolder(async (folder) => {
      const table = [
        "<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>",
        `<w:tr>${cell("許可", '<w:gridSpan w:val="1"/><w:vMerge w:val="restart"/>')}${cell("禁止")}</w:tr>`,
        `<w:tr>${cell("", "<w:vMerge/>")}<w:tc><w:p>${contentControl(true)}</w:p></w:tc></w:tr>`,
        "</w:tbl>",
      ].join("");
      assert.match(await readDocumentText(await wordWith(folder, table)), /許可 \| 禁止\n.*\| ☑/);
    }));
});

describe("readDocumentText on structure Word and mammoth take from different places", () => {
  it("refuses cells and note references inside alternate content", () =>
    inFolder(async (folder) => {
      const cells = [
        "<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid>",
        `<w:tr>${cell("項目")}${cell("許可")}${cell("禁止")}</w:tr>`,
        `<w:tr>${choiceOrFallback(cell("出張", '<w:gridSpan w:val="2"/>'), cell("出張"))}`,
        `<w:tc><w:p>${contentControl(true)}</w:p></w:tc>${choiceOrFallback("", cell(""))}</w:tr>`,
        "</w:tbl>",
      ].join("");
      const notes = `<w:p><w:r><w:t>許可</w:t></w:r>${choiceOrFallback(reference(1), reference(2))}<w:r><w:t>禁止</w:t></w:r>${choiceOrFallback(reference(2), reference(1))}</w:p>`;
      const files = await Promise.all([
        wordWith(folder, cells),
        wordWith(folder, notes, {
          "word/footnotes.xml": footnotes(contentControl(true), contentControl(false)),
          "word/_rels/document.xml.rels": NOTES_RELATIONSHIPS,
        }),
      ]);
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(ALTERNATE_STRUCTURE_MESSAGE)),
        ),
      );
    }));

  it("refuses a table with deleted cells still in it", () =>
    inFolder(async (folder) => {
      const deleted = (id: number): string =>
        `<w:cellDel w:id="${id}" w:author="y" w:date="2026-01-01T00:00:00Z"/>`;
      const table = [
        "<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>",
        `<w:tr>${cell("許可")}${cell("禁止", deleted(1))}</w:tr>`,
        `<w:tr>${cell("")}<w:tc><w:tcPr>${deleted(2)}</w:tcPr><w:p>${contentControl(true)}</w:p></w:tc></w:tr>`,
        "</w:tbl>",
      ].join("");
      const file = await wordWith(folder, table);
      await assert.rejects(readDocumentText(file), refusesWith(CELL_LAYOUT_MESSAGE));
    }));
});

describe("readDocumentText on content controls and notes Word and mammoth read apart", () => {
  it("refuses a content control with a second content, or a run beside its content", () =>
    inFolder(async (folder) => {
      const hidden = (extra: string): string =>
        fieldOf([" REF FORM", "CHECKBOX1 "], "", "禁止").replace(
          "<w:r><w:instrText>CHECKBOX1 </w:instrText></w:r>",
          `<w:sdt><w:sdtContent/>${extra}</w:sdt><w:r><w:instrText>CHECKBOX1 </w:instrText></w:r>`,
        );
      const files = await Promise.all(
        [
          "<w:sdtContent><w:r><w:instrText>X</w:instrText></w:r></w:sdtContent>",
          "<w:smartTag><w:r><w:instrText>X</w:instrText></w:r></w:smartTag>",
        ].map((extra) => wordWith(folder, paragraphWith(hidden(extra)))),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(CONTENT_CONTROL_SHAPE_MESSAGE)),
        ),
      );
    }));

  it("refuses a box in a comment, even when a note read twice would balance the count", () =>
    inFolder(async (folder) => {
      const comments = `<w:comments xmlns:w="${MAIN}" ${W14}><w:comment w:id="0">${paragraphWith(contentControl(false))}</w:comment></w:comments>`;
      const twice = `<w:p><w:r><w:t>A</w:t></w:r>${reference(1)}<w:r><w:t>B</w:t></w:r>${reference(1)}</w:p>`;
      const parts = {
        "word/footnotes.xml": footnotes(contentControl(false)),
        "word/_rels/document.xml.rels": NOTES_RELATIONSHIPS,
      };
      const withComment = await wordWith(folder, twice, {
        ...parts,
        "word/_rels/document.xml.rels": NOTES_RELATIONSHIPS.replace(
          "</Relationships>",
          '<Relationship Id="rId10" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/></Relationships>',
        ),
        "word/comments.xml": comments,
      });
      await assert.rejects(readDocumentText(withComment), refusesWith(CHECKBOX_VALUE_MESSAGE));
      const onlyTwice = await wordWith(folder, twice, parts);
      await assert.rejects(readDocumentText(onlyTwice), refusesWith(NOTE_REFERENCE_MESSAGE));
    }));

  it("still reads notes referenced once each, in order", () =>
    inFolder(async (folder) => {
      const once = `<w:p><w:r><w:t>許可</w:t></w:r>${reference(1)}<w:r><w:t>禁止</w:t></w:r>${reference(2)}</w:p>`;
      const file = await wordWith(folder, once, {
        "word/footnotes.xml": footnotes(contentControl(true), contentControl(false)),
        "word/_rels/document.xml.rels": NOTES_RELATIONSHIPS,
      });
      assert.match(await readDocumentText(file), /☑[^☐]*\n[^☑]*☐/);
    }));
});

describe("readDocumentText on alternate content outside a run, or with branches that differ", () => {
  const deletion = '<w:del w:id="7" w:author="a"/>';
  const text = (shown: string): string => `<w:r><w:t>${shown}</w:t></w:r>`;
  const cellOf = (inside: string): string => `<w:tc><w:p>${inside}</w:p></w:tc>`;
  const table = (row: string, heading = cell("許可") + cell("禁止")): string =>
    `<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid><w:tr>${heading}</w:tr><w:tr>${row}</w:tr></w:tbl>`;
  const tick = contentControl(true);

  it("refuses the shapes that moved a tick, revived a row or swapped headings", () =>
    inFolder(async (folder) => {
      const bodies = [
        table(
          cellOf(`<w:pPr><w:rPr>${choiceOrFallback("", deletion)}</w:rPr></w:pPr>${tick}`) +
            cell("X"),
        ),
        table(`<w:trPr>${choiceOrFallback(deletion, "")}</w:trPr>${cellOf(tick)}${cellOf("")}`),
        table(
          cellOf(tick) + cellOf(""),
          cellOf(choiceOrFallback(text("禁止"), text("許可"))) +
            cellOf(choiceOrFallback(text("許可"), text("禁止"))),
        ),
        `<w:p><w:r>${choiceOrFallback("<w:t>禁止</w:t>", "<w:t>許可</w:t>")}</w:r>${tick}</w:p>`,
        `<w:p><w:r>${choiceOrFallback("<w:t>不</w:t>", "").replace("<mc:Fallback></mc:Fallback>", "")}<w:t>許可</w:t></w:r>${tick}</w:p>`,
        `<w:p>${tick}${text("許可")}<w:r>${choiceOrFallback("", '<w:sym w:font="Wingdings" w:char="F0FE"/>')}<w:t>禁止</w:t></w:r></w:p>`,
        `<w:p>${text("10")}<w:r>${choiceOrFallback('<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>', "")}<w:t>2</w:t></w:r>${tick}</w:p>`,
      ];
      const files = await Promise.all(bodies.map((body) => wordWith(folder, body)));
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(ALTERNATE_STRUCTURE_MESSAGE)),
        ),
      );
    }));

  it("still reads a text box Word writes the same in both branches", () =>
    inFolder(async (folder) => {
      const inside = `<w:txbxContent><w:p>${text("許可")}</w:p></w:txbxContent>`;
      const shapes = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";
      const choice = `<w:drawing><wps:wsp xmlns:wps="${shapes}"><wps:txbx>${inside}</wps:txbx></wps:wsp></w:drawing>`;
      const fallback = `<w:pict><v:rect xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox>${inside}</v:textbox></v:rect></w:pict>`;
      const same = `<w:p><w:r>${choiceOrFallback(choice, fallback)}</w:r>${tick}</w:p>`;
      // mammoth writes a text box's paragraphs after the paragraph holding it.
      assert.equal(await readDocumentText(await wordWith(folder, same)), "☑\n許可");
    }));
});

describe("readDocumentText on fields left open where a story ends", () => {
  const text = (shown: string): string => `<w:r><w:t>${shown}</w:t></w:r>`;
  const tick = contentControl(true);

  it("refuses a field left open at the end of a text box", () =>
    inFolder(async (folder) => {
      const box =
        '<w:pict><v:rect xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent><w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r></w:p></w:txbxContent></v:textbox></v:rect></w:pict>';
      const body = `<w:p>${tick}<w:r>${box}</w:r><w:r><w:instrText>不</w:instrText></w:r>${text("許可")}</w:p>`;
      await assert.rejects(
        readDocumentText(await wordWith(folder, body)),
        refusesWith(FIELD_SHAPE_MESSAGE),
      );
    }));

  it("refuses a field left open at the end of a note", () =>
    inFolder(async (folder) => {
      const notes = [
        `<w:footnotes xmlns:w="${MAIN}" ${W14}>`,
        '<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r></w:p></w:footnote>',
        '<w:footnote w:id="1"><w:p><w:r><w:instrText>禁止</w:instrText></w:r></w:p></w:footnote></w:footnotes>',
      ].join("");
      const file = await wordWith(folder, `<w:p>${tick}${text("条件")}${reference(1)}</w:p>`, {
        "word/footnotes.xml": notes,
        "word/_rels/document.xml.rels": NOTES_RELATIONSHIPS,
      });
      await assert.rejects(readDocumentText(file), refusesWith(FIELD_SHAPE_MESSAGE));
    }));
});
