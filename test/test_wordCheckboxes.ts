import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sameTally, scanCheckboxes, type CheckboxScanResult } from "../src/core/wordCheckboxes.js";
import {
  ALTERNATE_STRUCTURE_MESSAGE,
  CELL_LAYOUT_MESSAGE,
  CONTENT_CONTROL_SHAPE_MESSAGE,
  FIELDS_TOO_DEEP_MESSAGE,
  FIELD_SHAPE_MESSAGE,
  NOTE_REFERENCE_MESSAGE,
  SHIFTED_ROW_MESSAGE,
} from "../src/core/wordMessages.js";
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
    assert.deepEqual(await scanXml(xml), {
      problem: null,
      tally: { ticked: 3, clear: 2 },
      unmergedMarks: [],
    });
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
    await expectEach(
      [noSeparator(run("☐")), noSeparator(run("A")), noSeparator(run(" "))].map(part),
      true,
    );
    await expectEach([noSeparator("")].map(part), false);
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

describe("scanCheckboxes on cell layout", () => {
  const tableWith = (properties: string): string =>
    part(`<w:tbl><w:tr><w:tc><w:tcPr>${properties}</w:tcPr><w:p/></w:tc></w:tr></w:tbl>`);
  const alternate = (inside: string): string =>
    `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="w14">${inside}</mc:Choice><mc:Fallback/></mc:AlternateContent>`;

  it("refuses a span, merge or horizontal merge in any form mammoth reads apart from Word", async () => {
    const refused = [
      '<w:gridSpan w:val="0"/>',
      '<w:gridSpan w:val="00"/>',
      '<w:gridSpan w:val="-1"/>',
      '<w:gridSpan w:val="2x"/>',
      '<w:gridSpan w:val=""/>',
      "<w:gridSpan/>",
      '<w:gridSpan w:val="2"/><w:gridSpan w:val="3"/>',
      `<w:gridSpan xmlns:s="${STRICT}" s:val="2" w:val="2"/>`,
      alternate('<w:gridSpan w:val="2"/>'),
      alternate("<w:vMerge/>"),
      '<w:vMerge w:val="x"/>',
      `<w:vMerge xmlns:s="${STRICT}" s:val="restart" w:val="continue"/>`,
      "<w:vMerge/><w:vMerge/>",
      "<w:hMerge/>",
      '<w:hMerge w:val="restart"/>',
      '<w:gridSpan w:val="1001"/>',
    ];
    await Promise.all(
      refused.map(async (properties) =>
        assert.equal(
          (await scanXml(tableWith(properties))).problem,
          CELL_LAYOUT_MESSAGE,
          properties,
        ),
      ),
    );
    const outsideCellProperties = [
      '<w:p><w:pPr><w:gridSpan w:val="2"/></w:pPr></w:p>',
      '<w:p><w:tcPr><w:gridSpan w:val="2"/></w:tcPr></w:p>',
      '<w:tbl><w:tr><w:tc><w:p><w:gridSpan w:val="2"/></w:p></w:tc></w:tr></w:tbl>',
    ];
    await Promise.all(
      outsideCellProperties.map(async (xml) =>
        assert.equal((await scanXml(part(xml))).problem, CELL_LAYOUT_MESSAGE, xml),
      ),
    );
  });

  it("passes the forms Word writes, and old forms kept in a tracked change", async () => {
    const passed = [
      '<w:gridSpan w:val="2"/>',
      '<w:gridSpan w:val="02"/>',
      '<w:gridSpan w:val="1000"/>',
      "<w:vMerge/>",
      '<w:vMerge w:val="restart"/>',
      '<w:vMerge w:val="continue"/>',
      '<w:gridSpan w:val="3"/><w:vMerge/>',
      '<w:tcPrChange w:id="1"><w:tcPr><w:gridSpan w:val="0"/><w:hMerge/></w:tcPr></w:tcPrChange>',
    ];
    await expectEach(passed.map(tableWith), false);
  });
});

describe("scanCheckboxes on where a field part sits", () => {
  const VML = "urn:schemas-microsoft-com:vml";

  it("reads a field in every container mammoth reads runs in, a text box included", async () => {
    const page = field([" PAGE "]);
    const textBox = `<w:p><w:r><w:pict><v:shape xmlns:v="${VML}"><v:textbox><w:txbxContent><w:p>${page}</w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r></w:p>`;
    const shapes = [
      ...["smartTag", "ins", "moveTo", "hyperlink", "customXml"].map(
        (wrapper) => `<w:p><w:${wrapper}>${page}</w:${wrapper}></w:p>`,
      ),
      textBox,
      ...["group", "rect", "roundrect"].map((shape) =>
        textBox.replace("<v:shape ", `<v:${shape} `).replace("</v:shape>", `</v:${shape}>`),
      ),
      textBox.replace("<w:pict>", "<w:object>").replace("</w:pict>", "</w:object>"),
      `<w:tbl><w:tr><w:tc><w:p>${page}</w:p></w:tc></w:tr></w:tbl>`,
    ];
    const results = await Promise.all(shapes.map((xml) => scanXml(part(xml))));
    results.forEach((result, index) => assert.equal(result.problem, null, shapes[index]));
  });

  it("refuses a field part below any element whose children mammoth does not read", async () => {
    const read = "<w:r><w:instrText>X</w:instrText></w:r>";
    const inField = (xml: string): string =>
      part([begin(), instruction(" PAGE "), xml, end()].join(""));
    const shapes = [
      `<w:p><w:proofErr w:type="spellStart"><w:smartTag>${read}</w:smartTag></w:proofErr></w:p>`,
      `<w:p><w:bookmarkStart w:id="0" w:name="a"><w:ins>${read}</w:ins></w:bookmarkStart></w:p>`,
      `<w:p><w:lastRenderedPageBreak><w:hyperlink>${read}</w:hyperlink></w:lastRenderedPageBreak></w:p>`,
      `<w:p><w:r><w:drawing><w:txbxContent><w:p>${read}</w:p></w:txbxContent></w:drawing></w:r></w:p>`,
    ];
    const results = await Promise.all(shapes.map((xml) => scanXml(inField(xml))));
    results.forEach((result, index) =>
      assert.equal(result.problem, FIELD_SHAPE_MESSAGE, shapes[index]),
    );
  });

  it("refuses a whole field below an element whose children mammoth does not read", async () => {
    const whole = [begin(), instruction(" PAGE "), end()].join("");
    const shapes = [
      `<w:p><w:proofErr w:type="spellStart"><w:smartTag>${whole}</w:smartTag></w:proofErr></w:p>`,
      `<w:p><w:bookmarkStart w:id="0" w:name="a"><w:ins>${whole}</w:ins></w:bookmarkStart></w:p>`,
      `<w:tbl><w:tr><w:tc>${whole}</w:tc></w:tr></w:tbl>`,
    ];
    const results = await Promise.all(shapes.map((xml) => scanXml(part(xml))));
    results.forEach((result, index) =>
      assert.equal(result.problem, FIELD_SHAPE_MESSAGE, shapes[index]),
    );
  });
});

const problemsOf = async (xmls: string[]): Promise<(string | null)[]> =>
  Promise.all(xmls.map(async (xml) => (await scanXml(xml)).problem));
const expectProblem = async (xmls: string[], problem: string | null): Promise<void> =>
  (await problemsOf(xmls)).forEach((found, index) => assert.equal(found, problem, xmls[index]));

describe("scanCheckboxes on structure Word and mammoth take from different places", () => {
  const alternate = (choice: string, fallback = ""): string =>
    `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="w14">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
  const cellTable = (row: string): string => `<w:tbl><w:tr>${row}</w:tr></w:tbl>`;

  it("refuses alternate content anywhere but in a run", async () => {
    await expectProblem(
      [
        cellTable(alternate("<w:tc><w:p/></w:tc>")),
        `<w:tbl>${alternate("", "<w:tr/>")}</w:tbl>`,
        alternate("<w:tbl/>"),
        `<w:p>${alternate("<w:r><w:t>A</w:t></w:r>", "<w:r><w:t>A</w:t></w:r>")}</w:p>`,
        `<w:p><w:r><w:rPr>${alternate("<w:b/>", "")}</w:rPr></w:r></w:p>`,
      ].map(part),
      ALTERNATE_STRUCTURE_MESSAGE,
    );
  });

  it("lets a content control hold its properties and one content only", async () => {
    await expectProblem(
      [
        "<w:sdt><w:sdtContent/><w:sdtContent/></w:sdt>",
        "<w:sdt><w:sdtPr/><w:sdtPr/><w:sdtContent/></w:sdt>",
        "<w:sdt><w:smartTag/><w:sdtContent/></w:sdt>",
        `<w:sdt xmlns:s="${STRICT}"><w:sdtContent/><s:sdtContent/></w:sdt>`,
      ].map(part),
      CONTENT_CONTROL_SHAPE_MESSAGE,
    );
    await expectProblem(
      [
        `<w:sdt><w:sdtPr/><w:sdtEndPr/><w:sdtContent><w:p>${field([" PAGE "])}</w:p></w:sdtContent></w:sdt>`,
        '<w:p><w:del w:id="1" w:author="a"><w:sdt><w:sdtContent/><w:sdtContent/></w:sdt></w:del></w:p>',
      ].map(part),
      null,
    );
  });
});

describe("scanCheckboxes on notes, cell changes and field containers", () => {
  const cellTable = (row: string): string => `<w:tbl><w:tr>${row}</w:tr></w:tbl>`;

  it("refuses a note referenced twice, or by an unclear id", async () => {
    const ref = (kind: string, id: string): string => `<w:r><w:${kind}Reference ${id}/></w:r>`;
    await expectProblem(
      [
        `<w:p>${ref("footnote", 'w:id="1"')}${ref("footnote", 'w:id="1"')}</w:p>`,
        `<w:p>${ref("endnote", 'w:id="2"')}</w:p><w:p>${ref("endnote", 'w:id="2"')}</w:p>`,
        `<w:p>${ref("footnote", "")}</w:p>`,
        `<w:p>${ref("footnote", `xmlns:s="${STRICT}" w:id="1" s:id="1"`)}</w:p>`,
      ].map(part),
      NOTE_REFERENCE_MESSAGE,
    );
    await expectProblem(
      [
        `<w:p>${ref("footnote", 'w:id="1"')}${ref("endnote", 'w:id="1"')}${ref("footnote", 'w:id="2"')}</w:p>`,
        `<w:p>${ref("footnote", 'w:id="1"')}<w:del w:id="9" w:author="a">${ref("footnote", 'w:id="1"')}</w:del></w:p>`,
      ].map(part),
      null,
    );
  });

  it("refuses a cell deleted or merged as a tracked change, but not one kept in history", async () => {
    await expectProblem(
      ["cellDel", "cellMerge"].map((change) =>
        part(cellTable(`<w:tc><w:tcPr><w:${change} w:id="1" w:author="a"/></w:tcPr><w:p/></w:tc>`)),
      ),
      CELL_LAYOUT_MESSAGE,
    );
    await expectProblem(
      [
        part(
          cellTable(
            '<w:tc><w:tcPr><w:tcPrChange w:id="1" w:author="a"><w:tcPr><w:cellDel w:id="2" w:author="a"/></w:tcPr></w:tcPrChange></w:tcPr><w:p/></w:tc>',
          ),
        ),
      ],
      null,
    );
  });

  it("reads a field in the notes and comments parts and in a content control", async () => {
    const page = `<w:p>${field([" PAGE "])}</w:p>`;
    const root = (outer: string, inner: string): string =>
      `<w:${outer}s xmlns:w="${MAIN}"><w:${inner} w:id="1">${page}</w:${inner}></w:${outer}s>`;
    await expectProblem(
      [
        root("footnote", "footnote"),
        root("endnote", "endnote"),
        root("comment", "comment"),
        part(`<w:sdt><w:sdtContent>${page}</w:sdtContent></w:sdt>`),
      ],
      null,
    );
  });
});
