import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readDocument } from "../src/node/readDocument.js";
import { inFolder, MAIN, wordWith } from "./wordFiles.js";

const level = (index: number): string =>
  `<w:lvl w:ilvl="${index}"><w:numFmt w:val="bullet"/><w:lvlText w:val="・"/></w:lvl>`;
const NUMBERING =
  `<w:numbering xmlns:w="${MAIN}"><w:abstractNum w:abstractNumId="0">${level(0)}${level(1)}</w:abstractNum>` +
  '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';

const listParagraph = (indent: number, text: string): string =>
  `<w:p><w:pPr><w:numPr><w:ilvl w:val="${indent}"/><w:numId w:val="1"/></w:numPr></w:pPr>` +
  (text === "" ? "" : `<w:r><w:t>${text}</w:t></w:r>`) +
  "</w:p>";
const inCell = (paragraphs: string): string =>
  '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid>' +
  `<w:tr><w:tc>${paragraphs}</w:tc></w:tr></w:tbl>`;

describe("Word list paragraphs in the layout", () => {
  const read = (folder: string, paragraphs: string) =>
    wordWith(folder, inCell(paragraphs), { "word/numbering.xml": NUMBERING }).then(readDocument);

  it("tells a box after an empty list paragraph from one without", () =>
    inFolder(async (folder) => {
      const a = await read(folder, listParagraph(1, "☑"));
      const b = await read(folder, listParagraph(0, "") + listParagraph(1, "☑"));
      assert.equal(a.text, b.text);
      assert.notEqual(a.layout, b.layout);
    }));
});
