import assert from "node:assert/strict";
import { describe, it } from "node:test";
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
      assert.equal(nestedText.split("\n").at(-1), "旅費 | [ X / Y ] | ☑ \\");
      assert.equal(flatText.split("\n").at(-1), "Y | ☑ \\");
    }));
});

describe("readDocumentText on a box moved to the next row of a merged column", () => {
  it("tells a cell's later paragraph from a row whose first column is covered", () =>
    inFolder(async (folder) => {
      const left = (first: boolean): string =>
        `<w:tc><w:tcPr>${first ? '<w:vMerge w:val="restart"/>' : "<w:vMerge/>"}</w:tcPr>${paragraph(first ? said("出張") : "")}</w:tc>`;
      const withBoxIn = async (domestic: boolean): Promise<string> => {
        const body = table(
          row(textCell("対象") + textCell("許可区分")) +
            row(left(true) + cell(paragraph(said("国内")) + paragraph(domestic ? tick : ""))) +
            row(left(false) + cell(paragraph(domestic ? "" : tick) + paragraph(said("海外")))),
          2,
        );
        return readDocumentText(await wordWith(folder, body));
      };
      assert.equal(await withBoxIn(true), "対象 | 許可区分 \\\n出張 | 国内\n| ☑ \\\n| 海外 \\");
      assert.notEqual(await withBoxIn(true), await withBoxIn(false));
    }));

  it("tells a box moved to the next row apart in the first column and in a one-column table", () =>
    inFolder(async (folder) => {
      const read = async (rows: string, columns: number): Promise<string> =>
        readDocumentText(await wordWith(folder, table(rows, columns)));
      const twoParagraphs = (top: string, bottom: string): string =>
        cell(paragraph(top) + paragraph(bottom));
      const oneColumn = async (
        first: [string, string],
        second: [string, string],
      ): Promise<string> => read(row(twoParagraphs(...first)) + row(twoParagraphs(...second)), 1);
      const upper = await oneColumn([said("国内"), tick], ["", said("海外")]);
      const lower = await oneColumn([said("国内"), ""], [tick, said("海外")]);
      assert.equal(upper, "国内\n☑ \\\n海外 \\");
      assert.notEqual(upper, lower);
      const single = async (top: string, bottom: string): Promise<string> =>
        read(row(cell(paragraph(top))) + row(cell(paragraph(bottom))), 1);
      assert.notEqual(await single(tick, ""), await single("", tick));
      const heading = row(textCell("許可") + textCell("禁止"));
      const firstColumn = async (
        first: [string, string],
        second: [string, string],
      ): Promise<string> =>
        read(
          heading +
            row(twoParagraphs(...first), oneShort) +
            row(twoParagraphs(...second) + textCell("X")),
          2,
        );
      assert.notEqual(
        await firstColumn([said("国内"), tick], ["", said("海外")]),
        await firstColumn([said("国内"), ""], [tick, said("海外")]),
      );
    }));
});
