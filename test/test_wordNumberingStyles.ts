import assert from "node:assert/strict";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import { hasMixedStyleLevels, NUMBERING_STYLE_MESSAGE } from "../src/core/wordNumberingStyles.js";
import { NUMBERING_DIFFERENCE_MESSAGE } from "../src/core/wordNumberingCompare.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const level = (index: string, format: string, style: string): string =>
  `<w:lvl${index}>${format}${style}<w:lvlText w:val="%1."/></w:lvl>`;
const linked = (index: number, format: string, styleId = "S"): string =>
  level(` w:ilvl="${index}"`, `<w:numFmt w:val="${format}"/>`, `<w:pStyle w:val="${styleId}"/>`);
const definition = (id: string, levels: string): string =>
  `<w:abstractNum w:abstractNumId="${id}">${levels}</w:abstractNum>`;
const FOREIGN = "urn:example:foreign";
const numbering = (inside: string, namespace = MAIN): string =>
  `<w:numbering xmlns:w="${namespace}" xmlns:ws="${STRICT}" xmlns:x="${FOREIGN}">${inside}</w:numbering>`;
const UNINDEXED_BULLET = level("", '<w:numFmt w:val="bullet"/>', '<w:pStyle w:val="S"/>');
const mixed = async (inside: string, namespace = MAIN): Promise<boolean> =>
  hasMixedStyleLevels(await readWordTree(numbering(inside, namespace)));
const twoDefinitions = (first: string, second: string): string =>
  definition("1", first) + definition("2", second);

const MIXED = [
  twoDefinitions(linked(0, "decimal"), linked(0, "bullet")),
  twoDefinitions(linked(0, "decimal"), linked(1, "decimal")),
  definition("1", linked(0, "bullet") + linked(1, "bullet")),
  twoDefinitions(level("", "", '<w:pStyle w:val="S"/>'), linked(0, "bullet")),
  twoDefinitions(
    level("", '<w:numFmt w:val="bullet"/>', '<w:pStyle w:val="S"/>'),
    linked(1, "bullet"),
  ),
  twoDefinitions(linked(0, "decimal", ""), linked(0, "bullet", "")),
  // mammoth reads the first of each, though a second is refused before this check.
  twoDefinitions(
    linked(0, "decimal"),
    level(
      ' w:ilvl="0"',
      '<w:numFmt w:val="bullet"/><w:numFmt w:val="decimal"/>',
      '<w:pStyle w:val="S"/>',
    ),
  ),
  twoDefinitions(
    linked(0, "decimal"),
    level(
      ' w:ilvl="0"',
      '<w:numFmt w:val="bullet"/>',
      '<w:pStyle w:val="S"/><w:pStyle w:val="T"/>',
    ),
  ),
  // "00" is not the key "0", so mammoth keeps the level without an index.
  definition("1", UNINDEXED_BULLET + level(' w:ilvl="00"', "", '<w:pStyle w:val="S"/>')),
  definition("1", linked(0, "decimal")) +
    definition("2", linked(0, "decimal", "T")) +
    definition(
      "3",
      '<ws:lvl ws:ilvl="0"><ws:numFmt ws:val="bullet"/><ws:pStyle ws:val="S"/></ws:lvl>',
    ),
];
const ALIKE = [
  twoDefinitions(linked(0, "decimal"), linked(0, "upperRoman")),
  twoDefinitions(linked(0, "decimal"), linked(0, "bullet", "T")),
  twoDefinitions(level(' w:ilvl="01"', "", '<w:pStyle w:val="S"/>'), linked(1, "decimal")),
  twoDefinitions(level("", "", '<w:pStyle w:val="S"/>'), linked(0, "decimal")),
  twoDefinitions(
    linked(0, "decimal"),
    level(' w:ilvl="0"', '<w:numFmt w:val="bullet"/>', "<w:pStyle/>"),
  ),
  definition("1", linked(0, "bullet") + linked(1, "decimal", "T")),
  "",
  // An ordinary list links no style at all.
  definition(
    "1",
    level(' w:ilvl="0"', '<w:numFmt w:val="bullet"/>', "") +
      level(' w:ilvl="1"', '<w:numFmt w:val="decimal"/>', ""),
  ),
  // A level indexed "0" displaces the one without an index, in either order.
  definition("1", UNINDEXED_BULLET + linked(0, "decimal")),
  definition("1", linked(0, "decimal") + UNINDEXED_BULLET),
  definition("1", UNINDEXED_BULLET + level(' w:ilvl="0"', "", "")) +
    definition("2", linked(0, "decimal")),
  // mammoth keeps the last level without an index, though a second one is refused before this.
  definition(
    "1",
    level("", '<w:numFmt w:val="decimal"/>', '<w:pStyle w:val="S"/>') + UNINDEXED_BULLET,
  ) + definition("2", linked(0, "bullet")),
];
const ELSEWHERE = [
  definition("1", linked(0, "decimal")) +
    `<w:num w:numId="1"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0">${linked(0, "bullet")}</w:lvlOverride></w:num>`,
  definition("1", linked(0, "decimal")) + definition("2", `<w:x>${linked(0, "bullet")}</w:x>`),
  definition("1", linked(0, "decimal")) +
    definition(
      "2",
      level(' w:ilvl="0"', '<w:numFmt w:val="bullet"/>', '<w:x><w:pStyle w:val="S"/></w:x>'),
    ),
  twoDefinitions(
    linked(0, "decimal"),
    level(' w:ilvl="0"', '<w:x><w:numFmt w:val="bullet"/></w:x>', '<w:pStyle w:val="S"/>'),
  ),
  `<w:x>${twoDefinitions(linked(0, "decimal"), linked(0, "bullet"))}</w:x>`,
  definition("1", linked(0, "decimal")) + `<w:x>${linked(0, "bullet")}</w:x>`,
  definition("1", linked(0, "decimal")) +
    definition(
      "2",
      level(' w:ilvl="0"', '<w:numFmt w:val="bullet"/>', "") + '<w:x><w:pStyle w:val="S"/></w:x>',
    ),
  definition("1", linked(0, "decimal")) +
    `<x:abstractNum w:abstractNumId="2">${linked(0, "bullet")}</x:abstractNum>`,
  definition("1", linked(0, "decimal")) +
    definition("2", '<x:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:pStyle w:val="S"/></x:lvl>'),
  twoDefinitions(
    linked(0, "decimal"),
    level(' w:ilvl="0"', '<w:numFmt w:val="bullet"/>', '<x:pStyle w:val="S"/>'),
  ),
  twoDefinitions(
    linked(0, "decimal"),
    level(' w:ilvl="0"', '<x:numFmt w:val="bullet"/>', '<w:pStyle w:val="S"/>'),
  ),
  twoDefinitions(
    linked(0, "decimal"),
    level(' w:ilvl="0"', '<w:numFmt w:val="bullet"/>', '<w:pStyle x:val="S"/>'),
  ),
  twoDefinitions(
    linked(0, "decimal"),
    level(' w:ilvl="0"', '<w:numFmt w:val="bullet"/>', '<w:pStyle val="S"/>'),
  ),
  twoDefinitions(
    linked(0, "decimal"),
    level(' w:ilvl="0"', '<w:numFmt x:val="bullet"/>', '<w:pStyle w:val="S"/>'),
  ),
];

describe("hasMixedStyleLevels", () => {
  it("finds one style linked to levels mammoth would read as different lists", async () => {
    const found = await Promise.all(MIXED.map((shape) => mixed(shape)));
    assert.deepEqual(
      found,
      MIXED.map(() => true),
    );
    assert.equal(
      await mixed(twoDefinitions(linked(0, "decimal"), linked(0, "bullet")), STRICT),
      true,
    );
  });

  it("leaves links that read the same whichever wins", async () => {
    const found = await Promise.all(ALIKE.map((shape) => mixed(shape)));
    assert.deepEqual(
      found,
      ALIKE.map(() => false),
    );
  });

  it("reads only the levels and properties mammoth reads", async () => {
    const found = await Promise.all(ELSEWHERE.map((shape) => mixed(shape)));
    assert.deepEqual(
      found,
      ELSEWHERE.map(() => false),
    );
  });
});

// mammoth lists number-like ids in numeric order, so string ids keep the order the file gives.
const intact = (id: string, format: string): string =>
  definition(id, linked(0, format)) +
  `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/></w:num>`;
const STYLED = '<w:p><w:pPr><w:pStyle w:val="S"/></w:pPr><w:r><w:t>出張</w:t></w:r></w:p>';
// Word numbers a paragraph from its style's own numbering, which the link points back to.
const NUMBERED_STYLE =
  `<w:styles xmlns:w="${MAIN}"><w:style w:type="paragraph" w:styleId="S"><w:name w:val="S"/>` +
  '<w:pPr><w:numPr><w:numId w:val="01"/></w:numPr></w:pPr></w:style></w:styles>';
const wordFile = (folder: string, definitions: string): Promise<string> =>
  wordWith(folder, STYLED, {
    "word/numbering.xml": numbering(definitions),
    "word/styles.xml": NUMBERED_STYLE,
  });

describe("readDocument on a style linked from two numberings", () => {
  it("refuses where the order of the definitions decides the list mammoth reads", () =>
    inFolder(async (folder) => {
      const ordered = intact("01", "decimal");
      const bullet = intact("02", "bullet");
      const html = await Promise.all(
        [ordered + bullet, bullet + ordered].map(async (definitions) => {
          const file = await wordFile(folder, definitions);
          await assert.rejects(readDocumentText(file), refusesWith(NUMBERING_STYLE_MESSAGE));
          return (await mammoth.convertToHtml({ path: file })).value;
        }),
      );
      assert.deepEqual(
        html.map((value) => value.slice(0, 4)),
        ["<ul>", "<ol>"],
      );
    }));

  // A style linked twice is still refused, by the check on what the style itself numbers.
  it("leaves one where either link gives the same list to the style check", () =>
    inFolder(async (folder) => {
      const file = await wordFile(folder, intact("01", "decimal") + intact("02", "lowerLetter"));
      await assert.rejects(readDocumentText(file), refusesWith(NUMBERING_DIFFERENCE_MESSAGE));
    }));
});
