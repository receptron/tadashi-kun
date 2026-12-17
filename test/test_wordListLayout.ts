import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readDocument } from "../src/node/readDocument.js";
import { inFolder, MAIN, wordWith } from "./wordFiles.js";

const level = (format: string, index: number): string =>
  `<w:lvl w:ilvl="${index}"><w:numFmt w:val="${format}"/><w:lvlText w:val="%1."/></w:lvl>`;
const numbering = ([outer, inner]: string[]): string =>
  `<w:numbering xmlns:w="${MAIN}"><w:abstractNum w:abstractNumId="0">${level(outer ?? "", 0)}${level(inner ?? "", 1)}</w:abstractNum>` +
  '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';

const listParagraph = (indent: number, text: string): string =>
  `<w:p><w:pPr><w:numPr><w:ilvl w:val="${indent}"/><w:numId w:val="1"/></w:numPr></w:pPr>` +
  (text === "" ? "" : `<w:r><w:t>${text}</w:t></w:r>`) +
  "</w:p>";
const inCell = (paragraphs: string): string =>
  '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid>' +
  `<w:tr><w:tc>${paragraphs}</w:tc></w:tr></w:tbl>`;

// mammoth draws the outer list for a lone inner item in the inner item's kind, so the formats
// are mixed to make the two shapes meet there.
const FORMATS = [
  ["bullet", "bullet"],
  ["bullet", "decimal"],
  ["decimal", "bullet"],
];

describe("Word list paragraphs in the layout", () => {
  FORMATS.forEach((formats) => {
    const read = async (folder: string, paragraphs: string) =>
      readDocument(
        await wordWith(folder, inCell(paragraphs), { "word/numbering.xml": numbering(formats) }),
      );

    void it(`tells a box after an empty list paragraph from one without (${formats.join(" / ")})`, () =>
      inFolder(async (folder) => {
        const a = await read(folder, listParagraph(1, "☑"));
        const b = await read(folder, listParagraph(0, "") + listParagraph(1, "☑"));
        assert.equal(a.text, b.text);
        assert.notEqual(a.layout, b.layout);
      }));
  });
});
