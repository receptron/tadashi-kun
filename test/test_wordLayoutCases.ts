import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readDocument } from "../src/node/readDocument.js";
import { BOOKMARK, inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";
import { MOVED_MARK_MESSAGE } from "../src/core/wordCheckboxes.js";
import { CELL_MERGING_MESSAGE } from "../src/core/wordMessages.js";

const said = (text: string, bold = false): string =>
  `<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t>${text}</w:t></w:r>`;
const paragraph = (inside: string): string => `<w:p>${inside}</w:p>`;

const plainRows = (between: string): string => {
  const row = (text: string): string => `<w:tr><w:tc>${paragraph(said(text))}</w:tc></w:tr>`;
  return `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid>${row("国内")}${between}${row("☑")}</w:tbl>`;
};
const cleanMerge =
  '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1800"/><w:gridCol w:w="1800"/></w:tblGrid>' +
  `<w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr>${paragraph(said("海外"))}</w:tc><w:tc>${paragraph(said("A"))}</w:tc></w:tr>` +
  `<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc><w:tc>${paragraph(said("B"))}</w:tc></w:tr></w:tbl>`;

const GO_BACK = '<w:bookmarkStart w:id="1" w:name="_GoBack"/><w:bookmarkEnd w:id="1"/>';
const oldMerge =
  '<w:tcPr><w:tcPrChange w:id="4" w:author="User"><w:tcPr><w:vMerge w:val="restart"/></w:tcPr></w:tcPrChange></w:tcPr>';

describe("Word merges and bookmarks across the document", () => {
  it("refuses a merged table beside another table with a bookmark between its rows", () =>
    inFolder(async (folder) => {
      await assert.rejects(
        readDocument(await wordWith(folder, plainRows(BOOKMARK) + paragraph("") + cleanMerge)),
        refusesWith(CELL_MERGING_MESSAGE),
      );
    }));

  it("refuses it when the merged table is in a footnote", () =>
    inFolder(async (folder) => {
      const notes = `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${cleanMerge}</w:footnote></w:footnotes>`;
      const body = plainRows(BOOKMARK) + paragraph('<w:r><w:footnoteReference w:id="1"/></w:r>');
      await assert.rejects(
        readDocument(await wordWith(folder, body, { "word/footnotes.xml": notes })),
        refusesWith(CELL_MERGING_MESSAGE),
      );
    }));

  it("reads a merged table with Word's own return bookmark between its rows", () =>
    inFolder(async (folder) => {
      const merged = cleanMerge.replace("</w:tr><w:tr>", `</w:tr>${GO_BACK}<w:tr>`);
      const reading = await readDocument(await wordWith(folder, merged));
      assert.deepEqual(reading, await readDocument(await wordWith(folder, cleanMerge)));
    }));

  it("reads a bookmark between rows when the only merge is tracked history", () =>
    inFolder(async (folder) => {
      const history = plainRows(BOOKMARK).replace("<w:tc>", `<w:tc>${oldMerge}`);
      const reading = await readDocument(await wordWith(folder, history));
      assert.match(reading.text, /☑/);
    }));
});

const fieldLink = (runs: string): string =>
  paragraph(
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "https://example.org/" </w:instrText></w:r>' +
      `<w:r><w:fldChar w:fldCharType="separate"/></w:r>${runs}<w:r><w:fldChar w:fldCharType="end"/></w:r>`,
  );

describe("Word field links in the layout", () => {
  it("keeps the layout when part of a field link's text is bolded", () =>
    inFolder(async (folder) => {
      const plain = await readDocument(await wordWith(folder, fieldLink(said("国内"))));
      const bolded = await readDocument(
        await wordWith(folder, fieldLink(said("国") + said("内", true))),
      );
      assert.deepEqual(bolded, plain);
    }));

  it("treats a link and no link alike, and still tells a moved box", () =>
    inFolder(async (folder) => {
      const read = async (body: string) => readDocument(await wordWith(folder, body));
      const plain = await read(paragraph(said("国内☑")));
      const forms = [
        fieldLink(said("国内☑")),
        paragraph(`<w:hyperlink>${said("国内☑")}</w:hyperlink>`),
        paragraph(`<w:hyperlink w:anchor="x">${said("国内☑")}</w:hyperlink>`),
      ];
      await Promise.all(forms.map(async (body) => assert.deepEqual(await read(body), plain, body)));
      const moved = await read(paragraph(said("国内")) + paragraph(said("☑")));
      assert.notEqual(moved.layout, plain.layout);
    }));
});

describe("Word paragraph marks moved under tracked changes", () => {
  it("refuses a cell whose paragraph mark was moved away, and reads it once accepted", () =>
    inFolder(async (folder) => {
      const moved =
        '<w:p><w:pPr><w:rPr><w:moveFrom w:id="1" w:author="a"/></w:rPr></w:pPr>' +
        '<w:moveFrom w:id="2" w:author="a"><w:r><w:t>旧規程を参照</w:t></w:r></w:moveFrom></w:p>';
      const table = (cell: string): string =>
        `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid><w:tr><w:tc>${cell}</w:tc></w:tr></w:tbl><w:p/>`;
      await assert.rejects(
        readDocument(await wordWith(folder, table(moved + paragraph(said("☑"))))),
        refusesWith(MOVED_MARK_MESSAGE),
      );
      const accepted = await readDocument(await wordWith(folder, table(paragraph(said("☑")))));
      assert.match(accepted.text, /☑/);
    }));
});
