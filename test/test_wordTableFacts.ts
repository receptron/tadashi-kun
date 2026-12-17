import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { htmlToReading } from "../src/core/htmlText.js";
import { MERGE_ACROSS_TABLES_MESSAGE } from "../src/core/wordMessages.js";
import { readDocument } from "../src/node/readDocument.js";
import { BOOKMARK, inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const said = (text: string): string => `<w:r><w:t>${text}</w:t></w:r>`;
const paragraph = (inside: string): string => `<w:p>${inside}</w:p>`;
const cell = (text: string, properties = ""): string =>
  `<w:tc>${properties === "" ? "" : `<w:tcPr>${properties}</w:tcPr>`}${paragraph(text === "" ? "" : said(text))}</w:tc>`;
const table = (properties: string, rows: string[][]): string =>
  `<w:tbl><w:tblPr>${properties}</w:tblPr><w:tblGrid><w:gridCol w:w="1800"/><w:gridCol w:w="1800"/></w:tblGrid>` +
  rows.map((cells) => `<w:tr>${cells.join("")}</w:tr>`).join("") +
  "</w:tbl>";
const FLOATING =
  '<w:tblpPr w:vertAnchor="page" w:horzAnchor="page" w:tblpX="1440" w:tblpY="3600"/>';
const unnamed = (ids: string[]): string =>
  `<w:styles xmlns:w="${MAIN}">${ids.map((id) => `<w:style w:type="table" w:styleId="${id}"/>`).join("")}</w:styles>`;

describe("Word tables Word keeps apart or joins", () => {
  it("tells which table a box joins when a floating table moves", () =>
    inFolder(async (folder) => {
      const three = (floats: number) =>
        ["国内", "☑", "海外"].map((text, index) =>
          table(index === floats ? FLOATING : "", [[cell(text), cell("")]]),
        );
      const read = async (floats: number) =>
        readDocument(await wordWith(folder, three(floats).join("") + paragraph("")));
      const [first, last] = [await read(0), await read(2)];
      assert.equal(first.text, last.text);
      assert.notEqual(first.layout, last.layout);
    }));

  it("joins by table styles the file defines without a name", () =>
    inFolder(async (folder) => {
      const read = async (second: string) =>
        readDocument(
          await wordWith(
            folder,
            table('<w:tblStyle w:val="X"/>', [[cell("国内"), cell("許可")]]) +
              table(`<w:tblStyle w:val="${second}"/>`, [[cell("海外"), cell("☑")]]) +
              paragraph(""),
            { "word/styles.xml": unnamed(["X", "Y"]) },
          ),
        );
      const [same, other] = [await read("X"), await read("Y")];
      assert.equal(same.text, other.text);
      assert.notEqual(same.layout, other.layout);
    }));
});

describe("Word merges across tables and deleted rows", () => {
  const restart = '<w:vMerge w:val="restart"/>';
  it("refuses a merge that continues into a table right after another", () =>
    inFolder(async (folder) => {
      const body =
        table("", [[cell("国内", restart), cell("許可")]]) +
        table("", [[cell("", "<w:vMerge/>"), cell("☑")]]) +
        paragraph("");
      await assert.rejects(
        readDocument(await wordWith(folder, body)),
        refusesWith(MERGE_ACROSS_TABLES_MESSAGE),
      );
    }));

  it("reads a bookmark between rows when the only merge is in deleted rows", () =>
    inFolder(async (folder) => {
      const plain = table("", [[cell("国内"), cell("許可")]]).replace(
        "</w:tr>",
        `</w:tr>${BOOKMARK}<w:tr>${cell("海外")}${cell("☑")}</w:tr>`,
      );
      const deleted = (id: number, text: string, merge: string) =>
        `<w:tr><w:trPr><w:del w:author="Editor" w:id="${id}"/></w:trPr>${cell(text, merge)}${cell("")}</w:tr>`;
      const tracked = table("", [[cell("現行"), cell("禁止")]]).replace(
        "<w:tr>",
        deleted(4, "旧", restart) + deleted(5, "", "<w:vMerge/>") + "<w:tr>",
      );
      const reading = await readDocument(await wordWith(folder, plain + paragraph("") + tracked));
      assert.match(reading.text, /現行/);
    }));
});

describe("cells covering rows the text cannot show", () => {
  it("tells a hidden row before the last from one after it", () => {
    const rows = (hiddenFirst: boolean) =>
      htmlToReading(
        "<table><tr><td>国内<td rowspan=2>☑<td rowspan=3>共通</tr>" +
          (hiddenFirst
            ? "<tr hidden></tr><tr><td>海外</td></tr>"
            : "<tr><td>海外</td></tr><tr hidden></tr>") +
          "</table>",
      );
    assert.equal(rows(true).text, rows(false).text);
    assert.notEqual(rows(true).layout, rows(false).layout);
  });

  it("tells a Word header cell reaching into the body from a web page header cell", () =>
    inFolder(async (folder) => {
      const header = "<w:trPr><w:tblHeader/></w:trPr>";
      const body = `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid><w:tr>${header}${cell("☑", '<w:vMerge w:val="restart"/>')}</w:tr><w:tr>${cell("", "<w:vMerge/>")}</w:tr></w:tbl>${paragraph("")}`;
      const word = await readDocument(await wordWith(folder, body));
      const web = htmlToReading(
        "<table><thead><tr><th rowspan=2><p>☑</p></th></tr></thead><tbody><tr></tr></tbody></table>",
      );
      assert.equal(word.text, web.text);
      assert.notEqual(word.layout, web.layout);
    }));
});

describe("a bookmark in a cell's last empty paragraph", () => {
  it("changes the reading, as the guide says", () =>
    inFolder(async (folder) => {
      const row = (last: string) =>
        `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1800"/><w:gridCol w:w="1800"/></w:tblGrid><w:tr>${cell("国内")}<w:tc>${paragraph(said("☑"))}${paragraph(last)}</w:tc></w:tr></w:tbl>${paragraph("")}`;
      const [plain, marked] = [
        await readDocument(await wordWith(folder, row(""))),
        await readDocument(await wordWith(folder, row(BOOKMARK))),
      ];
      assert.notEqual(plain.text, marked.text);
    }));
});
