import assert from "node:assert/strict";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import {
  hasStyleNumberingDifference,
  STYLE_NUMBERING_MESSAGE,
} from "../src/core/wordNumberingCompare.js";
import { EMPTY_NUMBERING, numberingModel } from "../src/core/wordNumberingModel.js";
import { paragraphNumberings, styleEntries } from "../src/core/wordStyleNumbering.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const FOREIGN = "urn:example:foreign";
const numPr = (numId?: string, ilvl?: string): string =>
  "<w:numPr>" +
  (ilvl === undefined ? "" : `<w:ilvl w:val="${ilvl}"/>`) +
  (numId === undefined ? "" : `<w:numId w:val="${numId}"/>`) +
  "</w:numPr>";
const style = (id: string, inside: string, attributes = ' w:type="paragraph"'): string =>
  `<w:style${attributes} w:styleId="${id}"><w:name w:val="${id}"/>${inside}</w:style>`;
const numbered = (id: string, numId?: string, ilvl?: string, base = ""): string =>
  style(id, `${base}<w:pPr>${numPr(numId, ilvl)}</w:pPr>`);
const basedOn = (id: string, base: string): string => style(id, `<w:basedOn w:val="${base}"/>`);
const paragraph = (properties: string): string =>
  `<w:p><w:pPr>${properties}</w:pPr><w:r><w:t>出張</w:t></w:r></w:p>`;
const styled = (id: string, numbering = ""): string =>
  paragraph(`<w:pStyle w:val="${id}"/>${numbering}`);

const level = (index: string, format: string, linkedStyle = ""): string =>
  `<w:lvl w:ilvl="${index}"><w:numFmt w:val="${format}"/>` +
  (linkedStyle === "" ? "" : `<w:pStyle w:val="${linkedStyle}"/>`) +
  "</w:lvl>";
const definition = (id: string, levels: string): string =>
  `<w:abstractNum w:abstractNumId="${id}">${levels}</w:abstractNum>`;
const instance = (id: string, abstractId: string, overrides = ""): string =>
  `<w:num w:numId="${id}"><w:abstractNumId w:val="${abstractId}"/>${overrides}</w:num>`;
// One list: level 0 decimal, level 1 bullet, each linked to the style given.
const list = (first = "", second = ""): string =>
  definition("1", level("0", "decimal", first) + level("1", "bullet", second)) + instance("1", "1");

type Shape = { body: string; styles: string; numbering: string };
const shape = (body: string, styles: string, numbering = list()): Shape => ({
  body,
  styles,
  numbering,
});

const differs = async ({ body, styles, numbering }: Shape): Promise<boolean> => {
  const story = await readWordTree(
    `<w:document xmlns:w="${MAIN}"><w:body>${body}</w:body></w:document>`,
  );
  const styleTree = await readWordTree(
    `<w:styles xmlns:w="${MAIN}" xmlns:x="${FOREIGN}">${styles}</w:styles>`,
  );
  const numberingTree = await readWordTree(
    `<w:numbering xmlns:w="${MAIN}">${numbering}</w:numbering>`,
  );
  return hasStyleNumberingDifference({
    paragraphs: paragraphNumberings(story),
    styles: styleEntries(styleTree),
    numbering: numberingModel(numberingTree),
  });
};

const DIFFERENT: Shape[] = [
  shape(styled("S"), numbered("S", "1")),
  shape(styled("S"), numbered("S", "1", "1"), list("S")),
  shape(styled("S"), numbered("S", "1"), list("", "S")),
  shape(
    paragraph(""),
    style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, ' w:type="paragraph" w:default="1"'),
  ),
  shape(styled("S"), basedOn("S", "B") + numbered("B", "1", "0")),
  shape(styled("S", numPr(undefined, "1")), numbered("S", "1"), list("S")),
  shape(styled("S"), style("S", `<w:pPr>${numPr("1", "0")}</w:pPr>`, "")),
  shape(styled("A"), basedOn("A", "B") + basedOn("B", "A")),
  shape(styled("S"), style("S", '<w:basedOn w:val="B"/><w:basedOn w:val="C"/>')),
  shape(
    paragraph(numPr("1", "0")),
    "",
    definition("1", level("0", "decimal")) +
      instance("1", "1", `<w:lvlOverride w:ilvl="0">${level("0", "bullet")}</w:lvlOverride>`),
  ),
  shape(
    paragraph(numPr("1", "0")),
    "",
    definition("1", level("0", "decimal")) +
      instance("1", "1", '<w:lvlOverride w:ilvl="0"><w:lvl w:ilvl="0"/></w:lvlOverride>'),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    definition("1", '<w:lvl><w:numFmt w:val="decimal"/></w:lvl>') + instance("1", "1"),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    definition("1", '<w:numStyleLink w:val="L"/>') + instance("1", "1"),
  ),
  shape(styled("S"), numbered("S", "1", "0") + style("S", "")),
];

const ALIKE: Shape[] = [
  shape(paragraph(""), ""),
  shape(styled("S"), numbered("S", "1", "0"), list("S")),
  shape(styled("S"), numbered("S", "1"), list("S")),
  shape(styled("S"), numbered("S", "0")),
  shape(paragraph(numPr("1", "1")), ""),
  shape(styled("S"), style("S", "") + style("S", "")),
  shape(styled("S"), style("S", `<w:pPr>${numPr("1", "0")}</w:pPr>`, ' w:type="character"')),
  shape(styled("S"), style("S", `<w:rPr>${numPr("1", "0")}</w:rPr>`)),
  shape(styled("S"), style("S", '<w:pPr><x:numPr><x:numId x:val="1"/></x:numPr></w:pPr>')),
  shape(styled("A", numPr("1", "0")), basedOn("A", "B") + basedOn("B", "A")),
  shape(
    paragraph(numPr("2", "0")),
    style("L", `<w:pPr>${numPr("1")}</w:pPr>`, ' w:type="numbering"'),
    list() + definition("2", '<w:numStyleLink w:val="L"/>') + instance("2", "2"),
  ),
  shape(styled("S"), basedOn("S", "B") + numbered("B", "1", "0"), list("S")),
];

describe("hasStyleNumberingDifference", () => {
  it("finds a paragraph Word numbers differently from mammoth", async () => {
    const found = await Promise.all(DIFFERENT.map(differs));
    assert.deepEqual(
      found,
      DIFFERENT.map(() => true),
    );
  });

  it("leaves paragraphs both number alike", async () => {
    const found = await Promise.all(ALIKE.map(differs));
    assert.deepEqual(
      found,
      ALIKE.map(() => false),
    );
  });

  it("reads nothing from an absent numbering part", () => {
    assert.equal(
      hasStyleNumberingDifference({ paragraphs: [], styles: [], numbering: EMPTY_NUMBERING }),
      false,
    );
  });
});

const NUMBERED_STYLE = `<w:styles xmlns:w="${MAIN}">${numbered("S", "1")}</w:styles>`;
const numberingPart = (inside: string): string =>
  `<w:numbering xmlns:w="${MAIN}">${inside}</w:numbering>`;

describe("readDocument on a paragraph numbered by its style", () => {
  it("refuses where mammoth would drop the number Word shows", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, styled("S"), {
        "word/styles.xml": NUMBERED_STYLE,
        "word/numbering.xml": numberingPart(list()),
      });
      await assert.rejects(readDocumentText(file), refusesWith(STYLE_NUMBERING_MESSAGE));
      assert.equal((await mammoth.convertToHtml({ path: file })).value, "<p>出張</p>");
    }));

  it("reads one whose list links back to the style", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, styled("S"), {
        "word/styles.xml": NUMBERED_STYLE,
        "word/numbering.xml": numberingPart(list("S")),
      });
      assert.match(await readDocumentText(file), /出張/);
      assert.equal((await mammoth.convertToHtml({ path: file })).value, "<ol><li>出張</li></ol>");
    }));
});
