import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasRepeatedNumbering, REPEATED_NUMBERING_MESSAGE } from "../src/core/wordNumberingKeys.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const numbering = (inside: string, namespace = MAIN): string =>
  `<w:numbering xmlns:w="${namespace}">${inside}</w:numbering>`;
const level = (index: string | null, format = "decimal"): string =>
  `<w:lvl${index === null ? "" : ` w:ilvl="${index}"`}><w:numFmt w:val="${format}"/></w:lvl>`;
const abstract = (id: string, levels: string): string =>
  `<w:abstractNum w:abstractNumId="${id}">${levels}</w:abstractNum>`;
const num = (id: string, abstractId: string, inside = ""): string =>
  `<w:num w:numId="${id}"><w:abstractNumId w:val="${abstractId}"/>${inside}</w:num>`;
const repeated = async (inside: string, namespace = MAIN): Promise<boolean> =>
  hasRepeatedNumbering(await readWordTree(numbering(inside, namespace)));

describe("hasRepeatedNumbering", () => {
  it("finds a key mammoth would read twice, in either order and either namespace", async () => {
    const shapes = [
      abstract("0", level("0", "decimal") + level("0", "bullet")),
      abstract("0", level("0", "bullet") + level("0", "decimal")),
      abstract("0", level(null) + level(null, "bullet")),
      abstract("0", level("0")) + abstract("0", level("1")),
      abstract("0", level("0")) + num("1", "0") + num("1", "0"),
      abstract("0", level("0") + abstract("1", level("0"))),
    ];
    const found = await Promise.all(
      [MAIN, STRICT].flatMap((namespace) => shapes.map((shape) => repeated(shape, namespace))),
    );
    assert.deepEqual(
      found,
      [...shapes, ...shapes].map(() => true),
    );
  });

  it("passes keys that differ, a level without its index beside level 0, and overrides", async () => {
    const shapes = [
      abstract("0", level("0") + level("1") + level("2")),
      abstract("0", level("0")) + abstract("1", level("0")),
      abstract("0", level(null) + level("0")),
      abstract("0", level("0")) + num("1", "0") + num("2", "0"),
      abstract("0", level("0")) +
        num("1", "0", `<w:lvlOverride w:ilvl="0">${level("0")}${level("0")}</w:lvlOverride>`),
      abstract("0", level("0") + level("00")),
      abstract("1", level("0")) + num("1", "1"),
    ];
    const found = await Promise.all(shapes.map((shape) => repeated(shape)));
    assert.deepEqual(
      found,
      shapes.map(() => false),
    );
  });
});

describe("readDocumentText on a numbering part with a repeated key", () => {
  const listed =
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>出張</w:t></w:r></w:p>';
  it("refuses the file, and reads it once the key is written once", () =>
    inFolder(async (folder) => {
      const twice = numbering(abstract("0", level("0") + level("0", "bullet")) + num("1", "0"));
      const once = numbering(abstract("0", level("0")) + num("1", "0"));
      await assert.rejects(
        readDocumentText(await wordWith(folder, listed, { "word/numbering.xml": twice })),
        refusesWith(REPEATED_NUMBERING_MESSAGE),
      );
      const text = await readDocumentText(
        await wordWith(folder, listed, { "word/numbering.xml": once }),
      );
      assert.match(text, /出張/);
    }));
});
