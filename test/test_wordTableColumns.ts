import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { inFolder, wordWith } from "./wordFiles.js";

const said = (text: string): string => `<w:r><w:t>${text}</w:t></w:r>`;
const paragraph = (inside: string): string => `<w:p>${inside}</w:p>`;
const cell = (inside: string): string => `<w:tc><w:tcPr/>${inside}</w:tc>`;
const textCell = (text: string): string => cell(paragraph(said(text)));
const row = (cells: string, properties = ""): string => `<w:tr>${properties}${cells}</w:tr>`;
const table = (rows: string, columns = 3): string =>
  `<w:tbl><w:tblPr/><w:tblGrid>${'<w:gridCol w:w="1800"/>'.repeat(columns)}</w:tblGrid>${rows}</w:tbl>`;
const tick =
  '<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="1"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:t>☒</w:t></w:r></w:sdtContent></w:sdt>';
const heading = row(textCell("項目") + textCell("許可") + textCell("禁止"));
const oneShort = '<w:trPr><w:gridAfter w:val="1"/></w:trPr>';

describe("readDocumentText on a table inside a table cell", () => {
  it("keeps the inner table on its cell's line, so a box after it keeps its column", () =>
    inFolder(async (folder) => {
      const inner = table(row(textCell("X")) + row(textCell("Y")), 1);
      const nested = table(
        heading + row(textCell("旅費") + cell(inner + paragraph("")) + cell(paragraph(tick))),
      );
      const flat = table(
        heading +
          row(textCell("旅費") + textCell("X"), oneShort) +
          row(textCell("Y") + cell(paragraph(tick)), oneShort),
      );
      const nestedText = await readDocumentText(await wordWith(folder, nested));
      const flatText = await readDocumentText(await wordWith(folder, flat));
      assert.equal(nestedText.split("\n").at(-1), "旅費 | [ X / Y ] | ☑");
      assert.equal(flatText.split("\n").at(-1), "Y | ☑");
    }));
});

describe("readDocumentText on articles written in table cells", () => {
  it("keeps the number of a cell's later paragraph at the start of its article", () =>
    inFolder(async (folder) => {
      const articles = paragraph(said("第1条 申請する。")) + paragraph(said("第2条 承認する。"));
      const text = await readDocumentText(
        await wordWith(folder, table(row(textCell("規程") + cell(articles)), 2)),
      );
      assert.deepEqual(
        splitArticles(text).map((article) => article.label),
        ["1行目", "第2条"],
      );
    }));
});
