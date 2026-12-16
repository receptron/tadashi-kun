import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ALTERNATE_STRUCTURE_MESSAGE,
  DELETED_MARK_MESSAGE,
  FIELD_SHAPE_MESSAGE,
  scanCheckboxes,
} from "../src/core/wordCheckboxes.js";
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
  const deletedMark = '<w:p><w:pPr><w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr></w:p>';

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
  const deletedMark = '<w:pPr><w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr>';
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
