import assert from "node:assert/strict";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import {
  hasTable,
  tableStylesNumbered,
  TABLE_STYLE_NUMBERING_MESSAGE,
} from "../src/core/wordTableStyleNumbering.js";
import { NUMBERING_DIFFERENCE_MESSAGE } from "../src/core/wordNumberingCompare.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const NUMBERING = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
const tableStyle = (inside: string, type = "table"): string =>
  `<w:style w:type="${type}" w:styleId="T">${inside}</w:style>`;
const stylesOf = (inside: string, main = MAIN): string =>
  `<w:styles xmlns:w="${main}">${inside}</w:styles>`;
const numberedIn = async (inside: string, main = MAIN): Promise<boolean> =>
  tableStylesNumbered(await readWordTree(stylesOf(inside, main)));

const NUMBERED_FORMS = [
  tableStyle(`<w:pPr>${NUMBERING}</w:pPr>`),
  tableStyle(`<w:tblStylePr w:type="wholeTable"><w:pPr>${NUMBERING}</w:pPr></w:tblStylePr>`),
  tableStyle(`<w:tblStylePr w:type="firstRow"><w:pPr>${NUMBERING}</w:pPr></w:tblStylePr>`),
  // A part's numbering counts whatever type the style names.
  tableStyle(
    '<w:tblStylePr w:type="band1Horz"><w:pPr><w:numPr/></w:pPr></w:tblStylePr>',
    "paragraph",
  ),
  tableStyle('<w:pPr><w:numPr><w:numId w:val="0"/></w:numPr></w:pPr>'),
  // Only a style directly under the root decides whose properties follow.
  tableStyle(`<w:name><w:style w:type="paragraph"/></w:name><w:pPr>${NUMBERING}</w:pPr>`),
  // Each style's own type decides, whichever comes first.
  tableStyle("", "paragraph") + tableStyle(`<w:pPr>${NUMBERING}</w:pPr>`),
  // Word may take a style under a name it keeps for tables as a table style, whatever the type.
  tableStyle(`<w:name w:val="Table Grid"/><w:pPr>${NUMBERING}</w:pPr>`, "paragraph"),
  tableStyle(`<w:pPr>${NUMBERING}</w:pPr><w:name w:val=" table grid "/>`, "character"),
  `<w:style w:styleId="T"><w:name w:val="Table Grid"/><w:pPr>${NUMBERING}</w:pPr></w:style>`,
  // The declared table type counts on its own, under a name Word keeps for another type.
  tableStyle(`<w:name w:val="heading 1"/><w:pPr>${NUMBERING}</w:pPr>`),
  // A numbered style counts though a plain one follows it.
  tableStyle(`<w:name w:val="Base"/><w:pPr>${NUMBERING}</w:pPr>`) +
    '<w:style w:type="table" w:styleId="U"><w:basedOn w:val="T"/></w:style>',
];
const PLAIN_FORMS = [
  "",
  tableStyle('<w:pPr><w:jc w:val="center"/></w:pPr>'),
  tableStyle(
    '<w:tblStylePr w:type="firstRow"><w:pPr><w:jc w:val="center"/></w:pPr></w:tblStylePr>',
  ),
  tableStyle(`<w:pPr>${NUMBERING}</w:pPr>`, "paragraph"),
  tableStyle(`<w:rPr>${NUMBERING}</w:rPr>`),
  `<w:docDefaults><w:pPrDefault><w:pPr>${NUMBERING}</w:pPr></w:pPrDefault></w:docDefaults>`,
  tableStyle(`<w:x><w:pPr>${NUMBERING}</w:pPr></w:x>`),
  tableStyle(`<x:pPr xmlns:x="urn:x">${NUMBERING}</x:pPr>`),
  tableStyle("") + tableStyle(`<w:pPr>${NUMBERING}</w:pPr>`, "paragraph"),
  tableStyle(`<w:name w:val="My Grid"/><w:pPr>${NUMBERING}</w:pPr>`, "paragraph"),
  tableStyle('<w:name w:val="Table Grid"/>', "paragraph"),
  tableStyle(`<w:name w:val="heading 1"/><w:pPr>${NUMBERING}</w:pPr>`, "paragraph"),
  tableStyle('<w:name w:val="Table Grid"/>') +
    tableStyle(`<w:pPr>${NUMBERING}</w:pPr>`, "paragraph"),
];

describe("tableStylesNumbered", () => {
  it("finds numbering a table style gives its cells, whole or by part, in either namespace", async () => {
    const found = await Promise.all(
      [MAIN, STRICT].flatMap((main) => NUMBERED_FORMS.map((form) => numberedIn(form, main))),
    );
    assert.deepEqual(
      found,
      found.map(() => true),
    );
  });
  it("leaves numbering that is not a table style's paragraph properties alone", async () => {
    const found = await Promise.all(PLAIN_FORMS.map((form) => numberedIn(form)));
    assert.deepEqual(
      found,
      found.map(() => false),
    );
  });
});

describe("hasTable", () => {
  it("finds a table at any depth and nothing else", async () => {
    const story = (inside: string, main = MAIN) =>
      readWordTree(`<w:document xmlns:w="${main}"><w:body>${inside}</w:body></w:document>`);
    assert.equal(hasTable(await story("<w:tbl/>")), true);
    assert.equal(hasTable(await story("<w:tbl/>", STRICT)), true);
    assert.equal(
      hasTable(await story("<w:sdt><w:sdtContent><w:tbl/></w:sdtContent></w:sdt>")),
      true,
    );
    assert.equal(hasTable(await story("<w:p><w:r><w:t>tbl</w:t></w:r></w:p>")), false);
    assert.equal(hasTable(await story('<x:tbl xmlns:x="urn:x"/>')), false);
  });
});

const LIST = `<w:numbering xmlns:w="${MAIN}"><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
const CELL = "<w:tc><w:p><w:r><w:t>出張</w:t></w:r></w:p></w:tc>";
const table = (style: string): string =>
  `<w:tbl><w:tblPr>${style}</w:tblPr><w:tr>${CELL}</w:tr></w:tbl>`;
const fileWith = (folder: string, body: string, style: string): Promise<string> =>
  wordWith(folder, body, {
    "word/styles.xml": stylesOf(style),
    "word/numbering.xml": LIST,
  });

describe("readDocumentText on numbering from a table style", () => {
  it("refuses a table under a numbered table style, which mammoth reads unnumbered", () =>
    inFolder(async (folder) => {
      for (const form of NUMBERED_FORMS.slice(0, 2)) {
        const file = await fileWith(folder, table('<w:tblStyle w:val="T"/>'), form);
        assert.equal(
          (await mammoth.convertToHtml({ path: file })).value,
          "<table><tr><td><p>出張</p></td></tr></table>",
        );
        await assert.rejects(readDocumentText(file), refusesWith(TABLE_STYLE_NUMBERING_MESSAGE));
      }
    }));
  it("refuses a table only in a footnote or an endnote, under the default table style", () =>
    inFolder(async (folder) => {
      for (const kind of ["footnote", "endnote"]) {
        const file = await wordWith(
          folder,
          `<w:p><w:r><w:t>出張</w:t></w:r><w:r><w:${kind}Reference w:id="1"/></w:r></w:p>`,
          {
            "word/styles.xml": stylesOf(
              `<w:style w:type="table" w:default="1" w:styleId="T"><w:pPr>${NUMBERING}</w:pPr></w:style>`,
            ),
            "word/numbering.xml": LIST,
            [`word/${kind}s.xml`]: `<w:${kind}s xmlns:w="${MAIN}"><w:${kind} w:id="1">${table("")}</w:${kind}></w:${kind}s>`,
          },
        );
        await assert.rejects(readDocumentText(file), refusesWith(TABLE_STYLE_NUMBERING_MESSAGE));
      }
    }));
});

describe("readDocumentText on a numbered table style nothing names", () => {
  it("refuses whatever the table names and however its paragraphs are numbered", () =>
    inFolder(async (folder) => {
      const plainU = '<w:style w:type="table" w:styleId="U"/>';
      const numberedCell = `<w:tbl><w:tblPr><w:tblStyle w:val="U"/></w:tblPr><w:tr><w:tc><w:p><w:pPr>${NUMBERING}</w:pPr><w:r><w:t>出張</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
      const file = await fileWith(folder, numberedCell, plainU + (NUMBERED_FORMS[0] ?? ""));
      await assert.rejects(readDocumentText(file), refusesWith(TABLE_STYLE_NUMBERING_MESSAGE));
    }));
  it("reports an earlier problem first", () =>
    inFolder(async (folder) => {
      const styledParagraph =
        '<w:p><w:pPr><w:pStyle w:val="S"/></w:pPr><w:r><w:t>出張</w:t></w:r></w:p>';
      const numberedParagraphStyle = `<w:style w:type="paragraph" w:styleId="S"><w:pPr>${NUMBERING}</w:pPr></w:style>`;
      const file = await fileWith(
        folder,
        styledParagraph + table('<w:tblStyle w:val="T"/>'),
        numberedParagraphStyle + (NUMBERED_FORMS[0] ?? ""),
      );
      await assert.rejects(readDocumentText(file), refusesWith(NUMBERING_DIFFERENCE_MESSAGE));
    }));
  it("reads a document with no table, or tables under a plain table style", () =>
    inFolder(async (folder) => {
      const noTable = await fileWith(folder, CELL.slice(6, -7), NUMBERED_FORMS[0] ?? "");
      assert.equal(await readDocumentText(noTable), "出張");
      const plain = await fileWith(folder, table('<w:tblStyle w:val="T"/>'), PLAIN_FORMS[1] ?? "");
      assert.equal(await readDocumentText(plain), "出張");
      // mammoth does not show comments, so a table in one is never read.
      const commented = await wordWith(folder, CELL.slice(6, -7), {
        "word/styles.xml": stylesOf(NUMBERED_FORMS[0] ?? ""),
        "word/numbering.xml": LIST,
        "word/comments.xml": `<w:comments xmlns:w="${MAIN}"><w:comment w:id="0">${table("")}</w:comment></w:comments>`,
      });
      assert.equal(await readDocumentText(commented), "出張");
    }));
});
