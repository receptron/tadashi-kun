import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import {
  hasRepeatedProperties,
  READ_ONCE,
  REPEATED_PROPERTIES_MESSAGE,
} from "../src/core/wordProperties.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const OTHER = "http://example.com/other";

const repeats = async (body: string, namespace = MAIN): Promise<boolean> =>
  hasRepeatedProperties(
    await readWordTree(`<w:body xmlns:w="${namespace}" xmlns:o="${OTHER}">${body}</w:body>`),
  );

const CELL_SPANNING_TWICE =
  '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid><w:tr><w:tc><w:tcPr/><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p/>';

describe("hasRepeatedProperties", () => {
  it("finds a second properties block of one kind under the same element", async () => {
    const twice = [
      "<w:p><w:pPr/><w:pPr/></w:p>",
      "<w:p><w:r><w:rPr/><w:rPr><w:vanish/></w:rPr><w:t>x</w:t></w:r></w:p>",
      "<w:tbl><w:tblPr/><w:tblPr/></w:tbl>",
      "<w:tbl><w:tr><w:trPr/><w:t/><w:trPr/></w:tr></w:tbl>",
      "<w:tbl><w:tr><w:tc><w:tcPr/><w:tcPr/></w:tc></w:tr></w:tbl>",
      "<w:p><w:pPr><w:numPr/><w:numPr/></w:pPr></w:p>",
      '<w:tc><w:tcPr><w:gridSpan w:val="1"/><w:gridSpan w:val="2"/></w:tcPr></w:tc>',
      '<w:r><w:rPr><w:b/><w:b w:val="0"/></w:rPr></w:r>',
      "<w:tr><w:trPr><w:del/><w:del/></w:trPr></w:tr>",
    ];
    const found = await Promise.all(twice.map((body) => repeats(body)));
    assert.deepEqual(
      found,
      twice.map(() => true),
    );
    assert.equal(await repeats("<w:p><w:pPr/><w:pPr/></w:p>", STRICT), true);
  });

  it("leaves one block of each kind, and blocks under different elements, alone", async () => {
    const once = [
      "<w:p><w:pPr><w:rPr/></w:pPr><w:r><w:rPr/></w:r><w:r><w:rPr/></w:r></w:p>",
      "<w:tbl><w:tblPr/><w:tblPrEx/><w:tr><w:trPr/><w:tc><w:tcPr/></w:tc></w:tr></w:tbl>",
      "<w:p><w:pPr/><o:pPr/></w:p>",
      "<w:p><o:pPr/><o:pPr/></w:p>",
      "<w:style><w:tblStylePr/><w:tblStylePr/></w:style>",
      "<w:p><w:del/><w:del/></w:p>",
      "<w:r><w:rPr><w:del/></w:rPr></w:r><w:r><w:rPr><w:del/></w:rPr></w:r>",
      "<w:r><o:rPr><w:del/><w:del/></o:rPr></w:r>",
    ];
    const found = await Promise.all(once.map((body) => repeats(body)));
    assert.deepEqual(
      found,
      once.map(() => false),
    );
  });

  it("does not look into the earlier properties a tracked change keeps", async () => {
    assert.equal(
      await repeats("<w:p><w:pPr><w:pPrChange><w:pPr/><w:pPr/></w:pPrChange></w:pPr></w:p>"),
      false,
    );
    assert.equal(
      await repeats("<w:r><w:rPr><w:rPrChange><w:rPr><w:b/></w:rPr></w:rPrChange></w:rPr></w:r>"),
      false,
    );
    assert.equal(
      await repeats("<w:r><w:rPr><o:rPrChange><w:rPr/><w:rPr/></o:rPrChange></w:rPr></w:r>"),
      true,
    );
    const nested = "<w:pPrChange><w:pPr><w:rPr/><w:rPr/></w:pPr></w:pPrChange>";
    assert.equal(await repeats(`<w:p><w:pPr>${nested}</w:pPr></w:p>`), false);
    assert.equal(await repeats("<w:p><w:otherChange><w:pPr/><w:pPr/></w:otherChange></w:p>"), true);
  });
});

const MAMMOTH_DOCX = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "node_modules",
  "mammoth",
  "lib",
  "docx",
);
const READ_ONCE_CALL = /(?:firstOrEmpty|first)\("w:([A-Za-z]+)"\)/g;

describe("READ_ONCE", () => {
  it("is every element mammoth reads only once, apart from those checked elsewhere", () => {
    const names = readdirSync(MAMMOTH_DOCX)
      .filter((file) => file.endsWith(".js"))
      .flatMap((file) =>
        Array.from(readFileSync(path.join(MAMMOTH_DOCX, file), "utf8").matchAll(READ_ONCE_CALL)),
      )
      .map((match) => match[1] ?? "");
    const checkedElsewhere = new Set(["del", "sdtContent"]);
    const expected = new Set(names.filter((name) => !checkedElsewhere.has(name)));
    assert.deepEqual([...READ_ONCE].sort(), [...expected].sort());
  });
});

describe("readDocumentText on repeated properties", () => {
  it("stops a Word file whose cell gives its span only in a second block", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, CELL_SPANNING_TWICE);
      await assert.rejects(readDocumentText(file), refusesWith(REPEATED_PROPERTIES_MESSAGE));
    }));

  it("stops a Word file whose styles repeat a block in one style", () =>
    inFolder(async (folder) => {
      const styles = `<w:styles xmlns:w="${MAIN}"><w:style w:type="paragraph" w:styleId="X"><w:pPr/><w:pPr/></w:style></w:styles>`;
      const file = await wordWith(folder, "<w:p><w:r><w:t>本文</w:t></w:r></w:p>", {
        "word/styles.xml": styles,
      });
      await assert.rejects(readDocumentText(file), refusesWith(REPEATED_PROPERTIES_MESSAGE));
    }));

  it("stops a Word file whose list numbering repeats a setting", () =>
    inFolder(async (folder) => {
      const numbering = `<w:numbering xmlns:w="${MAIN}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum></w:numbering>`;
      const file = await wordWith(folder, "<w:p><w:r><w:t>本文</w:t></w:r></w:p>", {
        "word/numbering.xml": numbering,
      });
      await assert.rejects(readDocumentText(file), refusesWith(REPEATED_PROPERTIES_MESSAGE));
    }));
});
