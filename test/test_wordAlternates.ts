import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scanCheckboxes } from "../src/core/wordCheckboxes.js";
import {
  ALTERNATE_STRUCTURE_MESSAGE,
  CHECKBOX_VALUE_MESSAGE,
  DELETED_MARK_MESSAGE,
  FIELD_SHAPE_MESSAGE,
  MOVED_MARK_MESSAGE,
} from "../src/core/wordMessages.js";
import { readWordTree } from "../src/node/wordParts.js";

const MAIN = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const MARKUP = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const part = (body: string): string =>
  `<w:document xmlns:w="${MAIN}"><w:body>${body}</w:body></w:document>`;
const problemsOf = async (xmls: string[]): Promise<(string | null)[]> =>
  Promise.all(xmls.map(async (xml) => scanCheckboxes(await readWordTree(xml)).problem));
const expectProblem = async (xmls: string[], problem: string | null): Promise<void> =>
  (await problemsOf(xmls)).forEach((found, index) => assert.equal(found, problem, xmls[index]));

const VML_NAMESPACE = "urn:schemas-microsoft-com:vml";
const SHAPES = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";
// A text box as Word writes it: a drawing for Word, the same box as a VML shape for older readers.
const choiceBox = (inside: string): string =>
  `<w:drawing><wps:wsp xmlns:wps="${SHAPES}"><wps:txbx><w:txbxContent>${inside}</w:txbxContent></wps:txbx></wps:wsp></w:drawing>`;
const fallbackBox = (inside: string): string =>
  `<w:pict><v:rect xmlns:v="${VML_NAMESPACE}"><v:textbox><w:txbxContent>${inside}</w:txbxContent></v:textbox></v:rect></w:pict>`;
const branches = (...parts: [string, string][]): string =>
  `<mc:AlternateContent xmlns:mc="${MARKUP}">${parts.map(([kind, inside]) => `<mc:${kind}${kind === "Choice" ? ' Requires="wps"' : ""}>${inside}</mc:${kind}>`).join("")}</mc:AlternateContent>`;
const boxRun = (choice: string, fallback: string): string =>
  `<w:p><w:r>${branches(["Choice", choiceBox(choice)], ["Fallback", fallbackBox(fallback)])}</w:r></w:p>`;
const said = (text: string, properties = ""): string =>
  `<w:p><w:r>${properties}<w:t>${text}</w:t></w:r></w:p>`;

describe("scanCheckboxes on text boxes Word writes as alternate content", () => {
  // Deliberately strict: only the shape Word writes passes, so some harmless files are refused.
  it("refuses branches that differ, are missing, misordered, or hold more than a drawing", async () => {
    const box = choiceBox(said("A"));
    await expectProblem(
      [
        boxRun(said("A"), said("B")),
        boxRun(said("A"), said("A", '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>')),
        boxRun(
          said("A", '<w:rPr><w:vertAlign w:val="subscript"/></w:rPr>'),
          said("A", '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>'),
        ),
        `<w:p>${branches(["Choice", box], ["Fallback", fallbackBox(said("A"))])}</w:p>`,
        `<w:p><w:r><mc:AlternateContent xmlns:mc="${MARKUP}"><w:Choice>${box}</w:Choice><mc:Fallback>${fallbackBox(said("B"))}</mc:Fallback></mc:AlternateContent></w:r></w:p>`,
        boxRun(said("A"), '<w:p><w:r><w:t>A</w:t><w:sym w:char="F0FE"/></w:r></w:p>'),
        boxRun(said("A"), ""),
        `<w:p><w:r>${branches(["Choice", box])}</w:r></w:p>`,
        `<w:p><w:r>${branches(["Fallback", fallbackBox(said("A"))], ["Choice", box])}</w:r></w:p>`,
        `<w:p><w:r>${branches(["Choice", box], ["Choice", box], ["Fallback", fallbackBox(said("A"))])}</w:r></w:p>`,
        `<w:p><w:r>${branches(["Choice", `${box}<w:sym w:char="F0FE"/>`], ["Fallback", fallbackBox(said("A"))])}</w:r></w:p>`,
        `<w:p><w:r>${branches(["Choice", "<w:t>A</w:t>"], ["Fallback", "<w:t>A</w:t>"])}</w:r></w:p>`,
      ].map(part),
      ALTERNATE_STRUCTURE_MESSAGE,
    );
  });

  it("passes the same box in both branches, whatever ids Word gives each copy", async () => {
    const W14_NS = "http://schemas.microsoft.com/office/word/2010/wordml";
    const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const withIds = (id: string): string =>
      `<w:p xmlns:w14="${W14_NS}" xmlns:r="${R_NS}" w14:paraId="${id}" w:rsidR="${id}"><w:bookmarkStart w:id="${id}" w:name="_${id}"/><w:hyperlink r:id="rId${id}"><w:r><w:t>A</w:t></w:r></w:hyperlink><w:bookmarkEnd w:id="${id}"/></w:p>`;
    const inner = `<w:p><w:r>${branches(["Choice", choiceBox(said("B"))], ["Fallback", fallbackBox(said("B"))])}</w:r></w:p>`;
    await expectProblem(
      [
        boxRun(said("A"), said("A")),
        boxRun(withIds("1"), withIds("2")),
        boxRun(inner, inner),
        `<w:p><w:r>${branches(["Choice", "<w:drawing/>"], ["Fallback", "<w:pict/>"])}</w:r></w:p>`,
      ].map(part),
      null,
    );
  });

  it("refuses a note reference in alternate content, and reads a table in a text box", async () => {
    await expectProblem(
      [
        '<w:p><w:r><w:footnoteReference w:id="1"/></w:r></w:p>',
        '<w:p><w:r><w:endnoteReference w:id="1"/></w:r></w:p>',
      ].map((inside) => part(boxRun(inside, inside))),
      ALTERNATE_STRUCTURE_MESSAGE,
    );
    const table = `<w:tbl><w:tblGrid><w:gridCol/></w:tblGrid><w:tr><w:tc>${said("A")}</w:tc></w:tr></w:tbl><w:p/>`;
    await expectProblem([part(boxRun(table, table))], null);
  });
});

describe("scanCheckboxes on where a story ends", () => {
  const begin = '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r></w:p>';
  const notes = (outer: string, inside: string): string =>
    `<w:${outer}s xmlns:w="${MAIN}"><w:${outer} w:id="1">${inside}</w:${outer}><w:${outer} w:id="2"><w:p/></w:${outer}></w:${outer}s>`;
  const deletedMark =
    '<w:p><w:pPr><w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr><w:r><w:t>旧</w:t></w:r></w:p>';

  it("refuses a field still open when a note, comment, cell, text box or body ends", async () => {
    await expectProblem(
      [
        notes("footnote", begin),
        notes("endnote", begin),
        notes("comment", begin),
        part(`<w:tbl><w:tr><w:tc>${begin}</w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>`),
        part(
          `<w:p><w:r><w:pict><v:rect xmlns:v="${VML_NAMESPACE}"><v:textbox><w:txbxContent>${begin}</w:txbxContent></v:textbox></v:rect></w:pict></w:r></w:p>`,
        ),
        part(begin),
      ],
      FIELD_SHAPE_MESSAGE,
    );
  });

  it("refuses a deleted mark on the last paragraph of a cell, note or text box only", async () => {
    await expectProblem(
      [
        part(`<w:tbl><w:tr><w:tc>${deletedMark}</w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>`),
        notes("footnote", deletedMark),
        part(
          `<w:p><w:r><w:pict><v:rect xmlns:v="${VML_NAMESPACE}"><v:textbox><w:txbxContent>${deletedMark}</w:txbxContent></v:textbox></v:rect></w:pict></w:r></w:p><w:p/>`,
        ),
        part(deletedMark),
      ],
      DELETED_MARK_MESSAGE,
    );
    await expectProblem(
      [
        part(`<w:tbl><w:tr><w:tc>${deletedMark}<w:p/></w:tc></w:tr></w:tbl>`),
        part(
          '<w:tbl><w:tr><w:tc><w:p><w:pPr><w:pPrChange w:id="2" w:author="a"><w:del w:id="1" w:author="a"/></w:pPrChange></w:pPr></w:p></w:tc></w:tr></w:tbl>',
        ),
        part(`${deletedMark}<w:p/>`),
      ],
      null,
    );
  });
});

describe("scanCheckboxes on review round 14's shapes", () => {
  const deletedMark =
    '<w:pPr><w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr><w:r><w:t>旧</w:t></w:r>';
  const cells = (first: string): string =>
    `<w:tbl><w:tr><w:tc>${first}</w:tc><w:tc><w:p/></w:tc></w:tr></w:tbl>`;
  const control = (inside: string): string =>
    `<w:sdt><w:sdtPr/><w:sdtContent>${inside}</w:sdtContent></w:sdt>`;
  const fieldChar = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
  const vmlBox = (inside: string): string => `<w:r>${fallbackBox(inside)}</w:r>`;
  const instruction = "<w:r><w:instrText>不</w:instrText></w:r>";

  it("refuses a deleted mark not followed at once by a plain paragraph beside it", async () => {
    await expectProblem(
      [
        cells(control(`<w:p>${deletedMark}</w:p>`)),
        cells(`<w:p>${deletedMark}</w:p>${control("<w:p/>")}`),
        cells(`<w:p>${deletedMark}</w:p><w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl><w:p/>`),
        `<w:p>${deletedMark}${said("本文").slice(5, -6)}</w:p>`,
      ].map(part),
      DELETED_MARK_MESSAGE,
    );
    await expectProblem(
      [cells(`<w:p>${deletedMark}</w:p><w:bookmarkEnd w:id="1"/><w:p/>`)].map(part),
      null,
    );
  });

  it("refuses a field that begins in one story and goes on in another", async () => {
    await expectProblem(
      [
        `<w:p>${fieldChar("begin")}${fieldChar("separate")}${vmlBox(`<w:p>${fieldChar("end")}${fieldChar("begin")}</w:p>`)}${instruction}${fieldChar("end")}</w:p>`,
        `<w:p>${fieldChar("begin")}${vmlBox(`<w:p>${instruction}</w:p>`)}${fieldChar("end")}</w:p>`,
        `<w:p>${fieldChar("begin")}${fieldChar("separate")}${vmlBox(`<w:p>${fieldChar("end")}</w:p>`)}</w:p>`,
      ].map(part),
      FIELD_SHAPE_MESSAGE,
    );
  });

  it("refuses a fallback text box mammoth does not reach, and anything beside the drawing", async () => {
    const text = said("ただし出張は禁止");
    const run = (choice: string, fallback: string): string =>
      `<w:p><w:r>${branches(["Choice", choice], ["Fallback", fallback])}</w:r></w:p>`;
    await expectProblem(
      [
        run(choiceBox(text), choiceBox(text)),
        run(choiceBox(text), fallbackBox(text).replaceAll("v:rect", "v:shapetype")),
        run("<w:drawing/>", "<w:drawing><w:t>しない</w:t></w:drawing>"),
        run("<w:drawing/>", '<w:pict><w:sym w:font="Wingdings" w:char="F0FE"/></w:pict>'),
        run("<w:drawing/>", ""),
        run("<w:drawing/>", "<w:pict/><w:pict/>"),
      ].map(part),
      ALTERNATE_STRUCTURE_MESSAGE,
    );
    await expectProblem([part(run(choiceBox(text), fallbackBox(text)))], null);
  });
});

describe("scanCheckboxes on review round 15's shapes", () => {
  const W14_NS = "http://schemas.microsoft.com/office/word/2010/wordml";
  const DRAWING_NS = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
  const blockBox = (paragraphs: string): string =>
    `<w:sdt xmlns:w14="${W14_NS}"><w:sdtPr><w14:checkbox><w14:checked w14:val="1"/></w14:checkbox></w:sdtPr><w:sdtContent>${paragraphs}</w:sdtContent></w:sdt>`;
  const fieldChar = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
  const deletedMark = '<w:p><w:pPr><w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr></w:p>';
  const position = `<wp:anchor xmlns:wp="${DRAWING_NS}"><mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="wp14"><wp:positionH/></mc:Choice><mc:Fallback><wp:positionH><wp:posOffset>1</wp:posOffset></wp:positionH></mc:Fallback></mc:AlternateContent></wp:anchor>`;

  it("reads what Word writes: a box as a paragraph, a position in alternate content, quiet marks", async () => {
    await expectProblem(
      [
        blockBox("<w:p><w:r><w:t>☒</w:t></w:r></w:p>"),
        blockBox('<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:t>☒</w:t></w:r></w:p>'),
        boxRun(said("A"), said("A")).replace("<wps:wsp ", `${position}<wps:wsp `),
        `${deletedMark}<w:bookmarkStart w:id="1" w:name="a"/><w:p/>`,
        `${deletedMark}<w:proofErr w:type="spellStart"/><w:p/>`,
      ].map(part),
      null,
    );
  });

  it("refuses a box inside alternate content, even the same ordinary box in both branches", async () => {
    const tickBox =
      '<w:p><w:sdt><w:sdtPr><w14:checkbox xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml"><w14:checked w14:val="1"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:t>☒</w:t></w:r></w:sdtContent></w:sdt></w:p>';
    await expectProblem([part(boxRun(tickBox, tickBox))], CHECKBOX_VALUE_MESSAGE);
    await expectProblem([part(tickBox)], null);
  });

  it("refuses two paragraphs in a box, a text box beside the drawing, and stray field marks", async () => {
    await expectProblem(
      [blockBox("<w:p><w:r><w:t>☒</w:t></w:r></w:p><w:p/>")].map(part),
      CHECKBOX_VALUE_MESSAGE,
    );
    const looseBox = "<w:txbxContent><w:p/></w:txbxContent>";
    await expectProblem(
      [
        `<w:p><w:r>${branches(["Choice", `<w:drawing/>${looseBox}`], ["Fallback", `<w:pict/>${looseBox}`])}</w:r></w:p>`,
      ].map(part),
      ALTERNATE_STRUCTURE_MESSAGE,
    );
    const vml = (inside: string): string => `<w:r>${fallbackBox(`<w:p>${inside}</w:p>`)}</w:r>`;
    await expectProblem(
      [
        `<w:p>${fieldChar("end")}</w:p>`,
        `<w:p>${fieldChar("separate")}</w:p>`,
        `<w:p>${fieldChar("begin")}${vml(fieldChar("separate"))}${fieldChar("end")}</w:p>`,
        `<w:p>${fieldChar("begin")}${fieldChar("begin")}${fieldChar("separate")}${fieldChar("end")}${fieldChar("separate")}${fieldChar("end")}</w:p>`,
      ].map(part),
      FIELD_SHAPE_MESSAGE,
    );
    await expectProblem(
      [
        `<w:p>${fieldChar("begin")}${fieldChar("begin")}${fieldChar("end")}${fieldChar("separate")}${fieldChar("end")}</w:p>`,
        `<w:p>${fieldChar("begin")}${fieldChar("separate")}${fieldChar("begin")}${fieldChar("separate")}${fieldChar("end")}${fieldChar("end")}</w:p>`,
      ].map(part),
      null,
    );
  });
});

describe("scanCheckboxes on review round 16's shapes", () => {
  const MATH_NS = "http://schemas.openxmlformats.org/officeDocument/2006/math";
  const DRAWING_NS = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
  const math = `<m:oMath xmlns:m="${MATH_NS}"><m:r><m:t>≦100</m:t></m:r></m:oMath>`;
  const position = `<wp:positionH xmlns:wp="${DRAWING_NS}"/>`;
  const inRun = (inside: string): string => `<w:p><w:r>${inside}</w:r></w:p>`;

  it("reads a choice without text only for a drawing's own settings", async () => {
    await expectProblem(
      [
        inRun(branches(["Choice", math], ["Fallback", ""])),
        inRun(branches(["Choice", position], ["Fallback", position])),
        `<w:p>${branches(["Choice", math], ["Fallback", ""])}</w:p>`,
        inRun(
          `<w:drawing><wp:anchor xmlns:wp="${DRAWING_NS}">${branches(["Choice", "<w:txbxContent><w:p><w:r><w:t>禁止</w:t></w:r></w:p></w:txbxContent>"], ["Fallback", position])}</wp:anchor></w:drawing>`,
        ),
      ].map(part),
      ALTERNATE_STRUCTURE_MESSAGE,
    );
  });

  it("refuses a text box placed in the alternate content itself, between its branches", async () => {
    const text = said("ただし出張は禁止");
    const between = `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="wps">${choiceBox(text)}</mc:Choice><w:txbxContent><w:p/></w:txbxContent><mc:Fallback>${fallbackBox(text)}</mc:Fallback></mc:AlternateContent>`;
    await expectProblem([part(`<w:p><w:r>${between}</w:r></w:p>`)], ALTERNATE_STRUCTURE_MESSAGE);
  });
});

describe("scanCheckboxes on review round 17's shapes", () => {
  const DRAWING_NS = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
  const OTHER_NS = "urn:example:not-a-drawing";
  const position = `<wp:positionH xmlns:wp="${DRAWING_NS}"/>`;
  const settingsIn = (frame: string, namespace: string): string =>
    `<w:p><w:r><w:drawing><wp:${frame} xmlns:wp="${namespace}">${branches(["Choice", position], ["Fallback", position])}</wp:${frame}></w:drawing></w:r></w:p>`;
  const fieldChar = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
  const page = `${fieldChar("begin")}<w:r><w:instrText> PAGE </w:instrText></w:r>${fieldChar("separate")}<w:r><w:t>1</w:t></w:r>${fieldChar("end")}`;

  it("compares text boxes without the indentation between their elements", async () => {
    const text = said("ただし出張は禁止");
    const indented = text.replaceAll("><", ">\n    <");
    await expectProblem([part(boxRun(indented, text)), part(boxRun(text, indented))], null);
    await expectProblem(
      [
        part(boxRun(said(" 禁止"), said("禁止"))),
        part(boxRun(said("禁止") + said(" "), said("禁止") + said(""))),
      ],
      ALTERNATE_STRUCTURE_MESSAGE,
    );
  });

  it("reads a drawing's settings in an inline drawing too, and only in a drawing's namespace", async () => {
    await expectProblem(
      [part(settingsIn("inline", DRAWING_NS)), part(settingsIn("anchor", DRAWING_NS))],
      null,
    );
    await expectProblem([part(settingsIn("anchor", OTHER_NS))], ALTERNATE_STRUCTURE_MESSAGE);
  });

  it("refuses words between a field's start and its separator, and reads a moved field", async () => {
    const wordsInCode = `<w:p>${fieldChar("begin")}<w:r><w:instrText> IF </w:instrText></w:r><w:r><w:t>不</w:t></w:r>${fieldChar("separate")}<w:r><w:t>許可</w:t></w:r>${fieldChar("end")}</w:p>`;
    await expectProblem([part(wordsInCode)], FIELD_SHAPE_MESSAGE);
    await expectProblem(
      [part(`<w:p><w:moveFrom w:id="1" w:author="a">${page}</w:moveFrom></w:p>`)],
      null,
    );
  });
});

describe("scanCheckboxes on review round 18's shapes", () => {
  const run = (inside: string): string => `<w:r>${inside}</w:r>`;
  const mark = (type: string): string => run(`<w:fldChar w:fldCharType="${type}"/>`);
  const code = (text: string): string => run(`<w:instrText>${text}</w:instrText>`);
  const SYMBOL = '<w:sym w:font="Wingdings" w:char="F0FE"/>';
  const field = (inCode: string, inResult: string): string =>
    `<w:p>${mark("begin")}${code(' IF 1 = 2 "')}${inCode}${code('" "" ')}${mark("separate")}${inResult}${mark("end")}</w:p>`;

  it("refuses anything mammoth would print before a field's separator, and reads it after", async () => {
    const shown = [SYMBOL, "<w:noBreakHyphen/>", "<w:tab/>", "<w:br/>"].map(run);
    await expectProblem(
      shown.map((inside) => part(field(inside, ""))),
      FIELD_SHAPE_MESSAGE,
    );
    await expectProblem(
      shown.map((inside) => part(field("", inside))),
      null,
    );
    await expectProblem([part(field(run("<w:rPr><w:b/></w:rPr><w:t></w:t>"), ""))], null);
    await expectProblem([part(field(run("<w:t> </w:t>"), ""))], FIELD_SHAPE_MESSAGE);
  });

  it("refuses a field begun inside a legacy box", async () => {
    const legacy = `<w:p>${run('<w:fldChar w:fldCharType="begin"><w:ffData><w:checkBox><w:default w:val="1"/></w:checkBox></w:ffData></w:fldChar>')}${code(" REF ")}${mark("begin")}${mark("end")}${code(" FORMCHECKBOX ")}${mark("end")}</w:p>`;
    await expectProblem([part(legacy)], FIELD_SHAPE_MESSAGE);
  });
});

describe("scanCheckboxes on review round 19's shapes", () => {
  const run = (inside: string): string => `<w:r>${inside}</w:r>`;
  const mark = (type: string): string => run(`<w:fldChar w:fldCharType="${type}"/>`);
  const code = (text: string): string => run(`<w:instrText>${text}</w:instrText>`);
  const SYMBOL = '<w:sym w:font="Wingdings" w:char="F0FE"/>';
  const amount = (inCode: string): string =>
    `<w:p>${run("<w:t>上限1</w:t>")}${mark("begin")}${code(' IF 1 = 2 "')}${inCode}${code('" "00" ')}${mark("separate")}${run("<w:t>00</w:t>")}${mark("end")}</w:p>`;

  it("refuses blank text or a paragraph's end before a field's separator", async () => {
    const shapes = [run('<w:t xml:space="preserve"> </w:t>'), "</w:p><w:p>"];
    await expectProblem(
      shapes.map((inCode) => part(amount(inCode))),
      FIELD_SHAPE_MESSAGE,
    );
    await expectProblem([part(amount("")), part(amount(run("<w:lastRenderedPageBreak/>")))], null);
  });

  it("reads each listed part between pieces of a field's code", async () => {
    const piece = code("1 = 2");
    const shapes = [
      '<w:bookmarkStart w:id="0" w:name="a"/><w:bookmarkEnd w:id="0"/>',
      '<w:proofErr w:type="spellStart"/>',
      `<w:ins w:id="1" w:author="a">${piece}</w:ins>`,
      `<w:moveTo w:id="1" w:author="a">${piece}</w:moveTo>`,
      `<w:customXml w:element="e">${piece}</w:customXml>`,
      `<w:smartTag w:element="e">${piece}</w:smartTag>`,
    ];
    await expectProblem(
      shapes.map((inCode) => part(amount(inCode))),
      null,
    );
  });

  it("reads deleted text and wrapper properties in field code, and refuses a link around it", async () => {
    const deleted = `<w:del w:id="1" w:author="a">${run(`<w:delText>x</w:delText>${SYMBOL}`)}</w:del>`;
    const tagged = `<w:smartTag w:uri="u" w:element="e"><w:smartTagPr><w:attr w:name="a" w:val="b"/></w:smartTagPr>${code("X")}</w:smartTag>`;
    await expectProblem([part(amount(deleted)), part(amount(tagged))], null);
    // Word never writes a link around field code, so it is refused even holding only code.
    await expectProblem(
      [part(amount(`<w:hyperlink>${code("X")}</w:hyperlink>`))],
      FIELD_SHAPE_MESSAGE,
    );
  });

  it("refuses a symbol or a note reference in field code, with or without a run around it", async () => {
    const wrapped = ["smartTag", "customXml", "hyperlink"].map(
      (tag) => `<w:${tag}>${SYMBOL}</w:${tag}>`,
    );
    const references = ["footnoteReference", "endnoteReference"].map((name) =>
      run(`<w:${name} w:id="1"/>`),
    );
    await expectProblem(
      [...wrapped, ...references].map((inCode) => part(amount(inCode))),
      FIELD_SHAPE_MESSAGE,
    );
  });
});

describe("scanCheckboxes on moved paragraph marks", () => {
  const movedMark = '<w:pPr><w:rPr><w:moveFrom w:id="1" w:author="a"/></w:rPr></w:pPr>';
  const movedRun = '<w:moveFrom w:id="2" w:author="a"><w:r><w:t>旧</w:t></w:r></w:moveFrom>';

  it("refuses a paragraph mark moved away, in the body, a cell or a note", async () => {
    await expectProblem(
      [
        part(`<w:p>${movedMark}${movedRun}</w:p><w:p/>`),
        part(`<w:tbl><w:tr><w:tc><w:p>${movedMark}</w:p><w:p/></w:tc></w:tr></w:tbl>`),
        `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1"><w:p>${movedMark}</w:p><w:p/></w:footnote></w:footnotes>`,
      ],
      MOVED_MARK_MESSAGE,
    );
  });

  it("passes a moved mark in a comment or a note separator, which mammoth does not write", async () => {
    const note = (kind: string, type: string) =>
      `<w:${kind}s xmlns:w="${MAIN}"><w:${kind} w:id="0"${type}><w:p>${movedMark}</w:p></w:${kind}></w:${kind}s>`;
    await expectProblem(
      [
        `<w:comments xmlns:w="${MAIN}"><w:comment w:id="0"><w:p>${movedMark}</w:p></w:comment></w:comments>`,
        note("footnote", ' w:type="separator"'),
        note("endnote", ' w:type="continuationSeparator"'),
      ],
      null,
    );
    await expectProblem(
      [note("footnote", ""), note("endnote", ' w:type="normal"')],
      MOVED_MARK_MESSAGE,
    );
  });

  it("passes moved-away text, and a moved mark kept only as history", async () => {
    await expectProblem(
      [
        part(`<w:p>${movedRun}</w:p>`),
        part(
          '<w:p><w:pPr><w:pPrChange w:id="3" w:author="a"><w:pPr><w:rPr><w:moveFrom w:id="1" w:author="a"/></w:rPr></w:pPr></w:pPrChange></w:pPr></w:p>',
        ),
        part('<w:p><w:pPr><w:rPr><w:moveTo w:id="1" w:author="a"/></w:rPr></w:pPr></w:p>'),
        part('<w:p><w:pPr><w:numPr><w:moveFrom w:id="1" w:author="a"/></w:numPr></w:pPr></w:p>'),
        part(
          `<w:tbl><w:tr><w:trPr><w:del w:id="7" w:author="b"/></w:trPr><w:tc><w:p>${movedMark}</w:p><w:p/></w:tc></w:tr><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>`,
        ),
      ],
      null,
    );
  });
});

describe("scanCheckboxes on moved marks in parts mammoth may still write", () => {
  it("still refuses a moved mark where mammoth may write the part after all", async () => {
    const movedMark = '<w:pPr><w:rPr><w:moveFrom w:id="1" w:author="a"/></w:rPr></w:pPr>';
    const strict = "http://purl.oclc.org/ooxml/wordprocessingml/main";
    const typed = (types: string) =>
      `<w:footnotes xmlns:w="${MAIN}" xmlns:s="${strict}"><w:footnote w:id="1"${types}><w:p>${movedMark}</w:p></w:footnote></w:footnotes>`;
    await expectProblem(
      [
        typed(' w:type="separator" s:type="normal"'),
        typed(' s:type="normal" w:type="separator"'),
        `<w:comment xmlns:w="${MAIN}"><w:body><w:p>${movedMark}</w:p></w:body></w:comment>`,
        `<w:comment xmlns:w="${MAIN}"><w:footnote w:id="1"><w:p>${movedMark}</w:p></w:footnote></w:comment>`,
        `<w:footnote xmlns:w="${MAIN}" w:type="separator"><w:footnote w:id="1"><w:p>${movedMark}</w:p></w:footnote></w:footnote>`,
      ],
      MOVED_MARK_MESSAGE,
    );
  });
});

describe("scanCheckboxes on a drawing's own settings in alternate content", () => {
  const TRANSITIONAL = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
  const STRICT = "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing";
  const WP14 = "http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing";
  const GRAPHIC =
    '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:blipFill><a:blip/></pic:blipFill></pic:pic></a:graphicData></a:graphic>';
  const alternate = (choice: string, fallback: string): string =>
    `<mc:AlternateContent xmlns:mc="${MARKUP}"><mc:Choice Requires="wp14">${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
  const drawing = (frame: string, namespace: string, inside: string): string =>
    `<w:p><w:r><w:drawing><wp:${frame} xmlns:wp="${namespace}" xmlns:wp14="${WP14}" xmlns:s="${STRICT}" xmlns:t="${TRANSITIONAL}">${inside}</wp:${frame}></w:drawing></w:r></w:p>`;
  const inBoth = (inside: (branch: string) => string): string[] =>
    ["inline", "anchor"].flatMap((frame) =>
      [TRANSITIONAL, STRICT].flatMap((namespace) =>
        ["s:docPr", "t:docPr"].map((description) =>
          drawing(frame, namespace, inside(`<${description} descr="B"/>`)),
        ),
      ),
    );

  it("reads a position chosen the way Word writes it, beside the description", async () => {
    const percent = alternate(
      '<wp:positionH relativeFrom="margin"><wp14:pctPosHOffset>1</wp14:pctPosHOffset></wp:positionH>',
      '<wp:positionH relativeFrom="page"><wp:posOffset>1</wp:posOffset></wp:positionH>',
    );
    const aligned = alternate(
      "<wp:positionV><wp:align>top</wp:align></wp:positionV>",
      "<wp:positionV/>",
    );
    const vertical = alternate(
      '<wp:positionV relativeFrom="margin"><wp14:pctPosVOffset>1</wp14:pctPosVOffset></wp:positionV>',
      '<wp:positionV relativeFrom="page"><wp:posOffset>1</wp:posOffset></wp:positionV>',
    );
    await expectProblem(
      [percent, aligned, vertical]
        .map((inside) => drawing("anchor", TRANSITIONAL, `<wp:docPr descr="A"/>${inside}`))
        .map(part),
      null,
    );
  });

  it("refuses a description in it, of either spelling, beside, before or instead of the own one", async () => {
    const direct = '<wp:docPr descr="A"/>';
    const bodies = [
      ...inBoth((description) => `${direct}${alternate(description, description)}`),
      ...inBoth((description) => `${alternate(description, description)}${direct}`),
      ...inBoth((description) => alternate("", description)),
    ];
    await expectProblem(bodies.map(part), ALTERNATE_STRUCTURE_MESSAGE);
  });

  it("refuses a picture, or any element Word does not write there, in either branch", async () => {
    const direct = '<wp:docPr descr="A"/>';
    const bodies = ["inline", "anchor"].flatMap((frame) =>
      [
        alternate(GRAPHIC, ""),
        alternate("", GRAPHIC),
        alternate("<wp:extent/>", "<wp:extent/>"),
      ].map((inside) => drawing(frame, TRANSITIONAL, `${direct}${inside}`)),
    );
    await expectProblem(bodies.map(part), ALTERNATE_STRUCTURE_MESSAGE);
  });
});
