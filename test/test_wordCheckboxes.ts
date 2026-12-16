import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FIELD_SHAPE_MESSAGE,
  LONG_FIELD_MESSAGE,
  FIELDS_TOO_DEEP_MESSAGE,
  SHIFTED_ROW_MESSAGE,
  sameTally,
  scanCheckboxes,
  type CheckboxScanResult,
} from "../src/core/wordCheckboxes.js";
import { readWordTree } from "../src/node/wordParts.js";

const scanXml = async (xml: string): Promise<CheckboxScanResult> =>
  scanCheckboxes(await readWordTree(xml));
const hasUnreadableCheckbox = async (xml: string): Promise<boolean> =>
  (await scanXml(xml)).problem !== null;
// Each case on its own, so a failure names the XML that broke.
const expectEach = (xmls: string[], expected: boolean): Promise<void[]> =>
  Promise.all(
    xmls.map(async (xml) => assert.equal(await hasUnreadableCheckbox(xml), expected, xml)),
  );

const MAIN = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WORD_2010 = "http://schemas.microsoft.com/office/word/2010/wordml";
const MARKUP = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const part = (body: string): string =>
  `<w:document xmlns:w="${MAIN}" xmlns:w14="${WORD_2010}"><w:body>${body}</w:body></w:document>`;
const box = (value: string): string =>
  `<w14:checkbox><w14:checked w14:val="${value}"/></w14:checkbox>`;
const legacy = (state: string): string => `<w:ffData><w:checkBox>${state}</w:checkBox></w:ffData>`;
const field = (instructions: string[], data = "", result = ""): string =>
  [
    `<w:r><w:fldChar w:fldCharType="begin">${data}</w:fldChar></w:r>`,
    ...instructions.map((text) => `<w:r><w:instrText>${text}</w:instrText></w:r>`),
    `<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${result}</w:t></w:r>`,
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
  ].join("");
const ticked = legacy('<w:default w:val="1"/>');
const content = (checkbox: string): string =>
  `<w:sdt><w:sdtPr>${checkbox}</w:sdtPr><w:sdtContent/></w:sdt>`;
const legacyField = (state: string): string => field([" FORMCHECKBOX "], legacy(state));

describe("hasUnreadableCheckbox", () => {
  it("passes the values Word and mammoth read alike", async () => {
    const values = ["0", "1", "true", "false", "on"];
    await expectEach(
      [
        ...values.map((value) => content(box(value))),
        ...values.map((value) => legacyField(`<w:default w:val="${value}"/>`)),
        legacyField("<w:checked/>"),
        content(box("&#48;")),
      ].map(part),
      false,
    );
  });

  it("finds any other value, however the name or the value is spelled", async () => {
    await expectEach(
      [
        part(content(box("off"))),
        part(content(box("OFF"))),
        part(content(box("o&#102;f"))),
        part(legacyField('<w:checked w:val="off"/>')),
        part(legacyField('<w:default w:val="no"/>')),
        part(content(box("off").replace("</w14:checkbox>", "</w14:checkbox >"))),
        part(content(`<x:checkbox xmlns:x="${WORD_2010}"><x:checked x:val="off"/></x:checkbox>`)),
        part(
          field(
            [" FORMCHECKBOX "],
            `<w:ffData><checkBox xmlns="${MAIN}"><w:checked w:val="off"/></checkBox></w:ffData>`,
          ),
        ),
        // A binding ends with its element, so the Word prefix is back for what follows.
        part(`<w:x xmlns:w="urn:other"/>${legacyField('<w:checked w:val="off"/>')}`),
        // A prefix rebound to the Word namespace inside an element that bound it elsewhere.
        `<w:x xmlns:w="urn:other"><w:ffData xmlns:w="${MAIN}"><w:checkBox><w:checked w:val="off"/></w:checkBox></w:ffData></w:x>`,
      ],
      true,
    );
  });

  it("leaves values that are not a checkbox's state alone", async () => {
    await expectEach(
      [
        part('<w:rStyle w:val="off"/>'),
        part(`${legacyField("")}<w:rStyle w:val="off"/>${legacyField("")}`),
        part('<w:ffData><w:ddList><w:default w:val="2"/></w:ddList></w:ffData>'),
        part('<w14:checked w14:val="off"/>'),
        part(
          content(
            '<w14:checkbox><w14:checked val="off" xmlns:o="urn:other" o:val="off"/></w14:checkbox>',
          ),
        ),
        // The nearest binding wins: here w is no longer the Word namespace.
        part(
          '<w:ffData xmlns:w="urn:other"><w:checkBox><w:checked w:val="off"/></w:checkBox></w:ffData>',
        ),
      ],
      false,
    );
  });
});

describe("hasUnreadableCheckbox on fields", () => {
  it("passes a FORMCHECKBOX field with its tick, however the instruction is split", async () => {
    await expectEach(
      [
        field([" FORMCHECKBOX "], ticked),
        field([" FORM", "CHECKBOX "], ticked),
        field([" FORMCHECKBOX \\* MERGEFORMAT "], ticked),
        field(['HYPERLINK "FORMCHECKBOX"']),
        field([" REF Text1 "]),
        field([" REF Text1 "]) + field([" FORMCHECKBOX "], ticked),
      ].map(part),
      false,
    );
  });

  it("finds a field mammoth would turn into a checkbox that Word does not show as one", async () => {
    const nested = [
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>IF </w:instrText></w:r>',
      field([" FORMCHECKBOX "], ticked),
      '<w:r><w:instrText> 1 </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>',
      '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
    ].join("");
    await expectEach(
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
        `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice>${content(box("1"))}</mc:Choice></mc:AlternateContent>`,
        // Word picks the ticked choice, mammoth the clear fallback.
        [
          `<w:sdt><w:sdtPr><w14:checkbox><mc:AlternateContent xmlns:mc="${MARKUP}">`,
          '<mc:Choice Requires="w14"><w14:checked w14:val="1"/></mc:Choice>',
          '<mc:Fallback><w14:checked w14:val="0"/></mc:Fallback>',
          "</mc:AlternateContent></w14:checkbox></w:sdtPr><w:sdtContent/></w:sdt>",
        ].join(""),
      ].map(part),
      true,
    );
  });

  it("reads field parts only in the Word namespace", async () => {
    const other = '<x:instrText xmlns:x="urn:other"> REF FORMCHECKBOX1 </x:instrText>';
    const xml = part(
      `<w:r><w:fldChar w:fldCharType="begin"/></w:r>${other}<w:r><w:fldChar w:fldCharType="end"/></w:r>`,
    );
    assert.equal(await hasUnreadableCheckbox(xml), false);
  });
});

describe("scanCheckboxes tally", () => {
  it("counts each box as mammoth will draw it", async () => {
    const xml = part(
      [
        content(box("1")),
        content(box("0")),
        field([" FORMCHECKBOX "], ticked),
        field([" FORMCHECKBOX "], legacy('<w:default w:val="1"/><w:checked w:val="0"/>')),
        field([" FORMCHECKBOX "], legacy("<w:checked/>")),
      ].join(""),
    );
    assert.deepEqual(await scanXml(xml), { problem: null, tally: { ticked: 3, clear: 2 } });
  });
});

describe("sameTally", () => {
  it("tells ticked and clear counts apart", () => {
    assert.equal(sameTally({ ticked: 1, clear: 2 }, { ticked: 1, clear: 2 }), true);
    assert.equal(sameTally({ ticked: 1, clear: 2 }, { ticked: 1, clear: 1 }), false);
    assert.equal(sameTally({ ticked: 1, clear: 2 }, { ticked: 2, clear: 2 }), false);
  });
});

// Each of these is also caught by counting the drawn boxes; here the scan must catch it alone.
describe("scanCheckboxes on its own", () => {
  it("refuses a box outside the two shapes it reads, or where mammoth would skip it", async () => {
    await expectEach(
      [
        box("1"),
        legacy('<w:default w:val="1"/>'),
        `<w:sdtPr>${box("1")}</w:sdtPr>`,
        `<w:moveFrom w:id="1" w:author="a">${content(box("1"))}</w:moveFrom>`,
        `<w:tbl><w:tr><w:trPr><w:del w:id="1" w:author="a"/></w:trPr><w:tc><w:p>${content(box("0"))}</w:p></w:tc></w:tr></w:tbl>`,
        // Word shows the choice; mammoth draws the box in the fallback.
        [
          `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="w14"><w:r><w:t>OK</w:t></w:r></mc:Choice>`,
          `<mc:Fallback>${legacyField('<w:default w:val="1"/>')}</mc:Fallback></mc:AlternateContent>`,
        ].join(""),
        // A field part in one branch only: Word and mammoth would split the fields differently.
        [
          `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Fallback>`,
          '<w:r><w:fldChar w:fldCharType="begin"/></w:r></mc:Fallback></mc:AlternateContent>',
          '<w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>',
        ].join(""),
      ].map(part),
      true,
    );
  });
});

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const begin = (data = ""): string =>
  `<w:r><w:fldChar w:fldCharType="begin">${data}</w:fldChar></w:r>`;
const separate = '<w:r><w:fldChar w:fldCharType="separate"/></w:r>';
const end = (data = ""): string => `<w:r><w:fldChar w:fldCharType="end">${data}</w:fldChar></w:r>`;
const instruction = (text: string): string => `<w:r><w:instrText>${text}</w:instrText></w:r>`;

describe("scanCheckboxes on fields mammoth reads apart from Word", () => {
  it("refuses a state or field character written twice under two Word namespaces", async () => {
    const twice = `<w:default w:val="1" xmlns:s="${STRICT}" s:val="0"/>`;
    await expectEach(
      [
        legacyField(twice),
        `<w:r><w:fldChar w:fldCharType="begin" xmlns:s="${STRICT}" s:fldCharType="end"/></w:r>`,
      ].map(part),
      true,
    );
  });

  it("refuses a second separator, and a box hung on a character that does not begin its field", async () => {
    await expectEach(
      [
        [
          begin(),
          instruction(" REF X "),
          separate,
          legacyField('<w:default w:val="1"/>'),
          separate,
          end(),
        ].join(""),
        [
          begin(),
          begin(),
          end(legacy('<w:default w:val="0"/>')),
          instruction(" FORMCHECKBOX "),
          end(),
        ].join(""),
      ].map(part),
      true,
    );
  });

  it("refuses fields nested deeper than Word documents nest them", async () => {
    const nested = (depth: number): string =>
      part(
        [
          ...Array.from({ length: depth }, () => begin()),
          ...Array.from({ length: depth }, () => instruction(" PAGE ") + end()),
        ].join(""),
      );
    assert.equal((await scanXml(nested(33))).problem, FIELDS_TOO_DEEP_MESSAGE);
    assert.equal((await scanXml(nested(32))).problem, null);
    assert.equal((await scanXml(part(field([" PAGE "]).repeat(3000)))).problem, null);
  });
});

const contentShowing = (shown: string): string =>
  `<w:sdt><w:sdtPr>${box("1")}</w:sdtPr><w:sdtContent>${shown}</w:sdtContent></w:sdt>`;
const run = (text: string): string => `<w:r><w:t>${text}</w:t></w:r>`;

describe("scanCheckboxes on what a box shows beside it", () => {
  it("passes a content control showing at most one character in one run", async () => {
    await expectEach(
      [
        contentShowing(""),
        contentShowing(run("☒")),
        contentShowing('<w:r><w:rPr><w:rFonts w:ascii="MS Gothic"/></w:rPr><w:t>☐</w:t></w:r>'),
        contentShowing(`<w:del>${run("☐")}</w:del>${run("☒")}`),
        contentShowing(
          `<w:bookmarkStart w:id="0" w:name="A"/>${run("☒")}<w:bookmarkEnd w:id="0"/>`,
        ),
      ].map(part),
      false,
    );
  });

  it("refuses a content control showing more than one run, more text, or other parts", async () => {
    await expectEach(
      [
        contentShowing(run("☒") + run("☐")),
        // Harmless as mammoth prints it, but Word writes one run, so any other shape is refused.
        contentShowing(run("") + run("☒")),
        contentShowing(run("許可しない")),
        contentShowing(`<w:ins>${run("☒")}</w:ins>`),
        contentShowing('<w:r><w:sym w:font="Wingdings" w:char="F0FE"/></w:r>'),
        contentShowing(`<w:sdt><w:sdtContent>${run("☒")}</w:sdtContent></w:sdt>`),
      ].map(part),
      true,
    );
  });

  it("refuses text anywhere between a legacy box's start and end, separated or not", async () => {
    const noSeparator = (inside: string): string =>
      [begin(ticked), instruction(" FORMCHECKBOX "), inside, end()].join("");
    await expectEach([noSeparator(run("☐")), noSeparator(run("A"))].map(part), true);
    await expectEach([noSeparator(""), noSeparator(run(" "))].map(part), false);
  });

  it("refuses a state element of the other kind of box", async () => {
    await expectEach(
      [
        content('<w14:checkbox><w:checked w:val="1"/></w14:checkbox>'),
        content('<w14:checkbox><w:checked w14:val="off"/></w14:checkbox>'),
        legacyField('<w14:checked w14:val="1"/>'),
      ].map(part),
      true,
    );
  });
});

describe("scanCheckboxes on fields and rows mammoth places differently", () => {
  it("refuses a field part outside a run, where mammoth does not read it", async () => {
    const hidden =
      "<w:r><w:rPr><w:instrText>X</w:instrText></w:rPr><w:instrText>CHECKBOX1 </w:instrText></w:r>";
    const result = await scanXml(part(`${instruction(" REF FORM")}${hidden}`));
    assert.equal(result.problem, FIELD_SHAPE_MESSAGE);
    assert.equal(
      (await scanXml(part('<w:p><w:fldChar w:fldCharType="begin"/></w:p>'))).problem,
      FIELD_SHAPE_MESSAGE,
    );
  });

  it("says a second separator is a field problem, with or without a box", async () => {
    const twice = [begin(), instruction(" PAGE "), separate, separate, end()].join("");
    assert.equal((await scanXml(part(twice))).problem, FIELD_SHAPE_MESSAGE);
  });

  it("refuses a row that starts after its first column, merged or not", async () => {
    const row = (gridBefore: string): string =>
      part(`<w:tbl><w:tr><w:trPr>${gridBefore}</w:trPr><w:tc><w:p/></w:tc></w:tr></w:tbl>`);
    const alternate = `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="w14"><w:gridBefore w:val="1"/></mc:Choice><mc:Fallback><w:gridBefore w:val="1"/></mc:Fallback></mc:AlternateContent>`;
    const refused = [
      alternate,
      '<w:gridBefore w:val="1"/>',
      "<w:gridBefore/>",
      '<w:gridBefore w:val="01"/>',
      `<w:gridBefore xmlns:s="${STRICT}" s:val="0" w:val="1"/>`,
    ];
    await Promise.all(
      refused.map(async (shape) =>
        assert.equal((await scanXml(row(shape))).problem, SHIFTED_ROW_MESSAGE, shape),
      ),
    );
    const history =
      '<w:trPrChange w:id="1"><w:trPr><w:gridBefore w:val="1"/></w:trPr></w:trPrChange>';
    await expectEach(
      [row('<w:gridBefore w:val="0"/>'), row('<w:gridBefore w:val="00"/>'), row(""), row(history)],
      false,
    );
  });
});

describe("scanCheckboxes on instructions Word reads as text", () => {
  it("refuses an instruction after its field's separator, or outside any field", async () => {
    const afterSeparator = [
      begin(ticked),
      instruction(" FORMCHECKBOX "),
      separate,
      instruction("禁止"),
      end(),
    ];
    const results = await Promise.all(
      [afterSeparator.join(""), instruction(" PAGE ")].map((xml) => scanXml(part(xml))),
    );
    results.forEach((result) => assert.equal(result.problem, FIELD_SHAPE_MESSAGE));
    const nested = [
      begin(),
      instruction(" IF "),
      separate,
      begin(),
      instruction(" PAGE "),
      end(),
      end(),
    ];
    assert.equal((await scanXml(part(nested.join("")))).problem, null);
  });

  it("refuses field parts in runs mammoth does not read: below properties or other elements", async () => {
    const hidden = (inside: string): string => `<w:r><w:rPr>${inside}</w:rPr><w:t>A</w:t></w:r>`;
    const read = "<w:r><w:instrText>X</w:instrText></w:r>";
    // Each inside an open field, so only where the run sits can make it wrong.
    const inField = (xml: string): string => [begin(), instruction(" PAGE "), xml, end()].join("");
    const shapes = [
      hidden(read),
      hidden('<w:r><w:fldChar w:fldCharType="end"/></w:r>'),
      `<w:p><w:pPr>${read}</w:pPr></w:p>`,
      ...["proofErr", "bookmarkStart", "lastRenderedPageBreak", "fldSimple", "dir"].map(
        (wrapper) => `<w:p><w:${wrapper}>${read}</w:${wrapper}></w:p>`,
      ),
      // A run under an element mammoth reads runs in, but with properties further up.
      hidden(`<w:p>${read}</w:p>`),
      `<w:p><w:pPr><w:p>${read}</w:p></w:pPr></w:p>`,
      `<w:p><w:pPrChange><w:p>${read}</w:p></w:pPrChange></w:p>`,
      `<w:r><w:fldChar w:fldCharType="begin"><w:p>${read}</w:p></w:fldChar></w:r>`,
    ].map(inField);
    const results = await Promise.all(shapes.map((xml) => scanXml(part(xml))));
    results.forEach((result, index) =>
      assert.equal(result.problem, FIELD_SHAPE_MESSAGE, shapes[index]),
    );
  });
});

describe("scanCheckboxes on instructions mammoth reads slowly", () => {
  it("refuses an instruction too long, or with too long a run of spaces, however it is split", async () => {
    const withInstruction = (pieces: string[]): string =>
      part([begin(), ...pieces.map(instruction), end()].join(""));
    const spaces = (count: number): string => " ".repeat(count);
    const refused = [
      [` PAGE${spaces(2048)}`],
      [" PAGE", spaces(65)],
      [" PAGE", spaces(40), spaces(25), "X"],
      [`${spaces(30)}`, `${spaces(35)}PAGE`],
      [`PA${spaces(65)}GE`],
      ["x".repeat(2049)],
      [`PAGE${spaces(40)}`, `${spaces(25)}X`],
      [`A${"\t".repeat(65)}B`],
      [`A${"\u3000".repeat(65)}B`],
      ["x".repeat(1024), "x".repeat(1025)],
    ];
    const passed = [
      [` PAGE${spaces(64)}`],
      [" PAGE", spaces(32), spaces(32), "X", spaces(64)],
      ["x".repeat(2048)],
    ];
    const check = async (pieces: string[], expected: string | null) =>
      assert.equal(
        (await scanXml(withInstruction(pieces))).problem,
        expected,
        JSON.stringify(pieces),
      );
    await Promise.all([
      ...refused.map((pieces) => check(pieces, LONG_FIELD_MESSAGE)),
      ...passed.map((pieces) => check(pieces, null)),
    ]);
  });
});

describe("scanCheckboxes on space runs across fields", () => {
  it("counts a run of spaces within one field's instruction only", async () => {
    const spaces = " ".repeat(64);
    const fields = [
      begin(),
      instruction(`PAGE${spaces}`),
      end(),
      begin(),
      instruction(`${spaces}PAGE`),
      end(),
    ];
    assert.equal((await scanXml(part(fields.join("")))).problem, null);
  });
});
