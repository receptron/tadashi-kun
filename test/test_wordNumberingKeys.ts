import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasRepeatedNumbering, REPEATED_NUMBERING_MESSAGE } from "../src/core/wordNumberingKeys.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const numbering = (inside: string, namespace = MAIN): string =>
  `<w:numbering xmlns:w="${namespace}" xmlns:s="${namespace === MAIN ? STRICT : MAIN}" xmlns:f="urn:f">${inside}</w:numbering>`;
const level = (index: string | null, format = "decimal"): string =>
  `<w:lvl${index === null ? "" : ` w:ilvl="${index}"`}><w:numFmt w:val="${format}"/></w:lvl>`;
const abstract = (id: string | null, levels: string): string =>
  `<w:abstractNum${id === null ? "" : ` w:abstractNumId="${id}"`}>${levels}</w:abstractNum>`;
const num = (id: string | null, abstractId: string, inside = ""): string =>
  `<w:num${id === null ? "" : ` w:numId="${id}"`}><w:abstractNumId w:val="${abstractId}"/>${inside}</w:num>`;
const repeatedIn = async (shapes: string[]): Promise<boolean[]> =>
  Promise.all(
    [MAIN, STRICT].flatMap((namespace) =>
      shapes.map(async (shape) =>
        hasRepeatedNumbering(await readWordTree(numbering(shape, namespace))),
      ),
    ),
  );

describe("hasRepeatedNumbering", () => {
  it("finds a key mammoth would read twice, in either order and either namespace", async () => {
    const shapes = [
      abstract("0", level("0", "decimal") + level("0", "bullet")),
      abstract("0", level("0", "bullet") + level("0", "decimal")),
      abstract("0", level(null) + level(null, "bullet")),
      abstract("0", level("0")) + abstract("0", level("1")),
      abstract("0", level("0")) + num("1", "0") + num("1", "0"),
      abstract(null, level("0")) + abstract("undefined", level("0", "bullet")),
      abstract("0", level("0")) + num(null, "0") + num("undefined", "0"),
      abstract("0", level("0") + '<w:lvl w:ilvl="1" s:ilvl="0"/>'),
      abstract("0", level("0")) + '<w:abstractNum w:abstractNumId="1" s:abstractNumId="0"/>',
      abstract("0", level(null) + level("1") + level(null, "bullet")),
      abstract("0", level("1") + level("1", "bullet")),
      abstract("0", level("") + level("", "bullet") + level("0")),
    ];
    const found = await repeatedIn(shapes);
    assert.deepEqual(
      found,
      found.map(() => true),
    );
  });

  it("passes keys mammoth reads apart, and what it does not read", async () => {
    const shapes = [
      abstract("0", level("0") + level("1") + level("2")),
      abstract("0", level("0")) + abstract("1", level("0")),
      abstract("0", level(null) + level("0")),
      abstract("0", level(null) + level(null, "bullet") + level("0")),
      abstract("0", level("0") + level(null) + level(null, "bullet")),
      abstract("0", level("0")) + num("1", "0") + num("2", "0"),
      abstract("0", level("0")) +
        num("1", "0", `<w:lvlOverride w:ilvl="0">${level("0")}${level("0")}</w:lvlOverride>`),
      abstract("0", level("0") + level("00")),
      abstract("1", level("0")) + num("1", "1"),
      abstract("0", level("0") + abstract("1", level("0"))),
      abstract("0", level("0")) +
        `<w:x>${abstract("0", level("0"))}${num("1", "0")}</w:x>` +
        num("1", "0"),
      abstract("0", level("0") + `<w:x>${level("0")}</w:x>`),
      abstract("0", level("0") + '<w:lvl s:ilvl="0" w:ilvl="1"/>'),
      abstract("0", level("0") + '<w:lvl w:ilvl="1" f:ilvl="0"/>'),
      abstract("0", level("0") + '<w:lvl w:ilvl="1" ilvl="0"/>'),
      abstract("0", level("0")) + '<w:abstractNum w:abstractNumId="1" f:abstractNumId="0"/>',
      abstract("0", level(null) + level("1")),
      abstract("0", level(null) + level("1")) + abstract("1", level(null) + level("1")),
      abstract("0", level("0")) + `<w:x>${level("0")}</w:x>`,
      abstract(null, "") + abstract("", ""),
      abstract("0", level("0")) + num(null, "0") + num("", "0"),
    ];
    const found = await repeatedIn(shapes);
    assert.deepEqual(
      found,
      found.map(() => false),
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

describe("hasRepeatedNumbering on the namespace of the elements", () => {
  it("counts the strict form of each element with the ordinary one", async () => {
    const found = await repeatedIn([
      abstract("0", level("0")) + '<s:abstractNum w:abstractNumId="0"/>',
      abstract("0", level("0")) + num("1", "0") + '<s:num w:numId="1"/>',
      abstract("0", level("0") + '<s:lvl w:ilvl="0"/>'),
    ]);
    assert.deepEqual(
      found,
      found.map(() => true),
    );
  });

  it("passes foreign and unqualified elements of the same names", async () => {
    const found = await repeatedIn(
      ["f:", ""].map(
        (prefix) =>
          abstract("0", level("0") + `<${prefix}lvl w:ilvl="0"/>`) +
          `<${prefix}abstractNum w:abstractNumId="0"/>` +
          num("1", "0") +
          `<${prefix}num w:numId="1"/>`,
      ),
    );
    assert.deepEqual(
      found,
      found.map(() => false),
    );
  });
});
