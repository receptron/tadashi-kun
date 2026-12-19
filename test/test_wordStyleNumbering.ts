import assert from "node:assert/strict";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import {
  hasStyleNumberingDifference,
  STYLE_NUMBERING_MESSAGE,
} from "../src/core/wordNumberingCompare.js";
import { EMPTY_NUMBERING, numberingModel } from "../src/core/wordNumberingModel.js";
import {
  COMPATIBILITY_RULE_MESSAGE,
  SETTINGS_ALTERNATE_MESSAGE,
} from "../src/core/wordSettingsAlternates.js";
import {
  defaultsNumbered,
  paragraphNumberings,
  styleEntries,
} from "../src/core/wordStyleNumbering.js";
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
const titled = (id: string, name: string, inside: string, type = "paragraph"): string =>
  `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>${inside}</w:style>`;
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

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";

const differsIn = (main: string) => async (shape: Shape) => {
  const { body, styles, numbering } = shape;
  const story = await readWordTree(
    `<w:document xmlns:w="${main}"><w:body>${body}</w:body></w:document>`,
  );
  const styleTree = await readWordTree(
    `<w:styles xmlns:w="${main}" xmlns:x="${FOREIGN}">${styles}</w:styles>`,
  );
  const numberingTree = await readWordTree(
    `<w:numbering xmlns:w="${main}">${numbering}</w:numbering>`,
  );
  return hasStyleNumberingDifference({
    paragraphs: paragraphNumberings(story),
    styles: styleEntries(styleTree),
    numbering: numberingModel(numberingTree),
    defaultsNumbered: defaultsNumbered(styleTree),
  });
};
const differs = differsIn(MAIN);

const DEFAULT = ' w:type="paragraph" w:default="1"';
const DEFAULTS_NUMBERED = `<w:docDefaults><w:pPrDefault><w:pPr>${numPr("1", "0")}</w:pPr></w:pPrDefault></w:docDefaults>`;
const decimals = (inside: string): string => definition("1", inside) + instance("1", "1");
const linkedTwice =
  definition("1", level("0", "decimal", "S")) +
  definition("2", level("0", "decimal", "S")) +
  instance("1", "1");
const overridden = (inside: string): string =>
  definition("1", level("0", "decimal", "S")) + instance("1", "1", inside);

const twin = (id: string, inside: string): string =>
  style(id, inside, ' w:type="character"') + numbered(id, "1");
const LONG_ID = "A".repeat(254);
const chain = (length: number): string =>
  Array.from({ length }, (_, at) => basedOn(at === 0 ? "S" : `B${at}`, `B${at + 1}`)).join("");

const DIFFERENT: Shape[] = [
  shape(styled("S"), numbered("S", "1")),
  shape(styled("S"), numbered("S", "1", "1"), list("S")),
  shape(styled("S"), numbered("S", "1", "01"), list("", "S")),
  shape(styled("S"), numbered("S", "1", "-1"), list("S")),
  shape(styled("S"), numbered("S", "1"), list("", "S")),
  shape(paragraph(""), style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT)),
  shape(styled("X"), style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT), list("X")),
  shape(
    paragraph(""),
    style("P", "", DEFAULT) + style("N", `<w:pPr>${numPr("1")}</w:pPr>`, DEFAULT),
  ),
  shape(styled("S"), basedOn("S", "B") + numbered("B", "1", "0"), list("S")),
  shape(styled("S"), basedOn("S", "B") + numbered("B", "1")),
  shape(styled("S"), numbered("S", undefined, "1", '<w:basedOn w:val="B"/>') + numbered("B", "1")),
  shape(
    styled("S"),
    numbered("S", "1", undefined, '<w:basedOn w:val="B"/>') + numbered("B", "1"),
    list("S"),
  ),
  shape(styled("S", numPr(undefined, "1")), numbered("S", "1"), list("S")),
  shape(styled("S", numPr("2")), numbered("S", "1"), list("S")),
  shape(styled("S", numPr("1")), "", list("S")),
  shape(styled("S"), style("S", ""), list("S")),
  shape(styled("S"), numbered("S", "1") + style("S", ""), list("S")),
  shape(styled("S"), twin("S", ""), list("S")),
  ...["NoList", "DefaultParagraphFont", "TableNormal", LONG_ID].map((id) =>
    shape(styled(id), numbered(id, "1"), list(id)),
  ),
  shape(styled("S"), numbered("S", "0"), list("S")),
  shape(styled("S"), numbered("S", "00"), list("S").replace('w:numId="1"', 'w:numId="00"')),
  shape(styled("S"), numbered("S", "01"), list("S")),
  ...["1e2", "-1", ""].map((id) =>
    shape(styled("S"), numbered("S", id), list("S").replace('w:numId="1"', `w:numId="${id}"`)),
  ),
  shape(styled("S"), numbered("S", "1"), list("S") + instance("01", "1")),
  // A number or level written without a value is read as absent by mammoth; Word's reading is unknown.
  shape(
    styled("S"),
    style("S", '<w:pPr><w:numPr><w:ilvl/><w:numId w:val="1"/></w:numPr></w:pPr>'),
    list("S"),
  ),
  shape(
    styled("S"),
    style("S", '<w:pPr><w:numPr><w:ilvl val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>'),
    list("S"),
  ),
  shape(styled("S", "<w:numPr><w:numId/></w:numPr>"), numbered("S", "1"), list("S")),
  shape(
    styled("S", '<w:numPr><w:ilvl w:val="0"/><w:numId/></w:numPr>'),
    numbered("S", "1"),
    list("S"),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals(level("0", "decimal", "S") + level("-1", "decimal")),
  ),
  shape(
    styled("S", '<w:numPr><w:ilvl/><w:numId w:val="1"/></w:numPr>'),
    numbered("S", "1"),
    list("S"),
  ),
  // A level beside a removal is not the plain removal.
  shape(styled("S"), style("S", '<w:pPr><w:numPr><w:ilvl/><w:numId w:val="0"/></w:numPr></w:pPr>')),
  shape(
    styled("S"),
    style("S", '<w:pPr><w:numPr><w:ilvl val="0"/><w:numId w:val="0"/></w:numPr></w:pPr>'),
  ),
  shape(styled("S"), numbered("S", "00", "1")),
  // Word may give an id of its choosing to a style without one, to a later copy, or read an unknown
  // type as a paragraph, so any of these with style numbering in the document stops it.
  shape(
    styled("S"),
    `<w:style w:type="paragraph"><w:name w:val="S"/><w:pPr>${numPr("1")}</w:pPr></w:style>`,
  ),
  shape(styled("S"), style("X", "") + titled("X", "S", `<w:pPr>${numPr("1")}</w:pPr>`)),
  shape(
    styled("A"),
    basedOn("A", "S") +
      `<w:style w:type="paragraph"><w:name w:val="S"/><w:pPr>${numPr("1")}</w:pPr></w:style>`,
  ),
  shape(styled("S"), numbered("S", "1").replace('w:type="paragraph"', 'w:type=""')),
  shape(styled("S"), numbered("S", "1").replace('w:type="paragraph"', 'w:type="list"')),
  shape(paragraph(""), style(LONG_ID, "") + numbered("N", "1"), list("N")),
  shape(styled("S"), numbered("", "1")),
  // The shared XML reader turns a literal line separator into a space; Word keeps the character.
  shape(styled("A\u2028B"), numbered("A&#x2028;B", "1")),
  shape(styled("A\u0085B"), numbered("A&#x85;B", "1")),
  shape(styled("A&#x2028;B"), numbered("A\u2028B", "1")),
  shape(styled("S"), basedOn("S", "A\u2028B") + numbered("A&#x2028;B", "1")),
  // Every copy of a base and every base a style names are followed.
  shape(styled("S"), basedOn("S", "B") + style("B", "") + numbered("B", "1")),
  shape(
    styled("S"),
    style("S", '<w:basedOn w:val="B"/><w:basedOn w:val="N"/>') +
      style("B", "") +
      numbered("N", "1"),
  ),
  shape(
    styled("S"),
    style("S", '<w:basedOn w:val="N"/><w:basedOn w:val="B"/>') +
      style("B", "") +
      numbered("N", "1"),
  ),
  // An empty id is not one Word is known to resolve as written.
  shape(styled(""), numbered("", "1"), list("")),
  shape(styled(""), style("", "") + style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT)),
  // A style named in the document's paragraph defaults may bring numbering to every paragraph.
  shape(
    paragraph(""),
    '<w:docDefaults><w:pPrDefault><w:pPr><w:pStyle w:val="S"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      numbered("S", "1"),
    list("S"),
  ),
  // Bases are followed past the first.
  shape(styled("S"), chain(2) + numbered("B2", "1")),
  shape(
    paragraph(""),
    basedOn("N", "B1").replace(' w:type="paragraph"', DEFAULT) +
      basedOn("B1", "B2") +
      numbered("B2", "1"),
  ),
  // A base's numbering counts even when the style gives the same level the list links.
  shape(
    styled("S"),
    numbered("S", "1", "1", '<w:basedOn w:val="B"/>') + numbered("B", "1", "0"),
    list("", "S"),
  ),
  // Word may apply the default instead of a style it cannot tell apart, so a numbered one counts.
  shape(styled("X"), style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT)),
  shape(
    styled("S"),
    style("S", "", ' w:type="character"') +
      style("S", "") +
      style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT),
  ),
  shape(
    styled(LONG_ID),
    style(LONG_ID, "") + style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT),
  ),
  shape(
    styled("S"),
    style("S", "") + style("S", "") + style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT),
  ),
  // A name Word keeps for another type may change the style's type.
  shape(styled("S"), titled("S", "Book Title", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), titled("S", " book title ", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), titled("S", "Book Title", "", "character"), list("S")),
  shape(
    styled("S"),
    titled("S", "heading 1", `<w:pPr>${numPr("1")}</w:pPr>`, "character"),
    list("S"),
  ),
  shape(styled("S"), titled("S", "heading 1", `<w:pPr>${numPr("1")}</w:pPr>`, "character")),
  shape(styled("S"), titled("S", "Light Grid Accent 3", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), titled("S", "Outline List 2", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), numbered("S", "1"), list("S") + definition("01", level("0", "decimal"))),
  shape(
    styled("S"),
    numbered("S", "1"),
    definition("1", level("0", "decimal", "S")) + '<w:num w:numId="1"/>',
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    list("S").replace('w:abstractNumId w:val="1"/>', 'w:abstractNumId w:val="01"/>'),
  ),
  shape(styled("S"), numbered("S", "1"), linkedTwice),
  shape(
    styled("S"),
    numbered("S", "1"),
    definition("1", level("0", "decimal")) +
      definition("2", level("0", "decimal", "S")) +
      instance("1", "1"),
  ),
  shape(styled("S"), numbered("S", "1"), decimals(level("0", "none", "S"))),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals(level("0", "decimal", "S") + level("00", "bullet")),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals(level("0", "decimal", "S") + level("1", "decimal") + level("01", "bullet")),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals(level("0", "decimal", "S") + level("9", "decimal")),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals(level("0", "decimal", "S") + '<w:lvl><w:numFmt w:val="bullet"/></w:lvl>'),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals('<w:numStyleLink w:val="L"/>' + level("0", "decimal", "S")),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    decimals("<w:numStyleLink/>" + level("0", "decimal", "S")),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    overridden(`<w:lvlOverride w:ilvl="0">${level("0", "bullet")}</w:lvlOverride>`),
  ),
  shape(styled("S"), numbered("S", "1") + DEFAULTS_NUMBERED, list("S")),
  shape(paragraph(""), DEFAULTS_NUMBERED),
  // The walk must still reach the first copy's base after the second copy loops back.
  shape(
    styled("S"),
    style("S", '<w:basedOn w:val="N"/>') +
      style("S", '<w:basedOn w:val="B"/>') +
      basedOn("B", "S") +
      numbered("N", "1", "0"),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    definition("1.0", level("0", "decimal", "S")) +
      '<w:num w:numId="1"><w:abstractNumId w:val="1.0"/></w:num>',
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    list("S") + definition("2", '<w:lvl><w:numFmt w:val="decimal"/><w:pStyle w:val="S"/></w:lvl>'),
  ),
];

const ALIKE: Shape[] = [
  shape(paragraph(""), ""),
  shape(styled("S"), numbered("S", "1"), list("S")),
  shape(styled("S"), numbered("S", "1", "0"), list("S")),
  shape(styled("S"), numbered("S", "1", "1"), list("", "S")),
  // The longest id Word keeps and the deepest level both still pass.
  shape(
    styled(LONG_ID.slice(1)),
    numbered(LONG_ID.slice(1), "1", "8"),
    decimals(level("0", "decimal") + level("8", "decimal", LONG_ID.slice(1))),
  ),
  shape(styled("S"), numbered("S", "0")),
  shape(styled("S"), numbered("S", "00")),
  shape(paragraph(numPr("1", "1")), ""),
  shape(paragraph(numPr("1")), ""),
  shape(paragraph(numPr(undefined, "1")), ""),
  shape(styled("S", numPr("1", "0")), numbered("S", "1"), list("", "S")),
  shape(styled("A", numPr("1", "0")), basedOn("A", "B") + basedOn("B", "A")),
  shape(styled("A"), basedOn("A", "B") + basedOn("B", "A")),
  shape(styled("S"), basedOn("S", "X")),
  shape(styled("S"), chain(4000)),
  shape(styled("S"), style("S", "") + style("S", "")),
  shape(styled("S"), style("S", `<w:pPr>${numPr("1", "0")}</w:pPr>`, ' w:type="character"')),
  shape(styled("S"), style("S", `<w:rPr>${numPr("1", "0")}</w:rPr>`)),
  shape(styled("S"), style("S", '<w:pPr><x:numPr><x:numId x:val="1"/></x:numPr></w:pPr>')),
  shape(styled("S"), style("S", `<w:pPr>${numPr("1")}</w:pPr>`, ""), list("S")),
  shape(styled("S"), basedOn("S", "B") + style("B", ""), list("T")),
  shape(
    styled("S"),
    numbered("S", "1", undefined, '<w:basedOn w:val="B"/>') + style("B", ""),
    list("S"),
  ),
  shape(paragraph(""), style("P", "", DEFAULT) + style("Q", "", DEFAULT)),
  // An unclear styles part matters only where styles bring numbering.
  shape(
    styled("S"),
    '<w:style w:type="paragraph"><w:name w:val="S"/></w:style>' + style("X", "") + style("X", ""),
  ),
  shape(paragraph(numPr("1", "0")), style("X", "") + style("X", "") + numbered("N", "1")),
  shape(styled("S"), titled("S", "heading 1", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("S"), titled("S", "Heading 2 custom", `<w:pPr>${numPr("1")}</w:pPr>`), list("S")),
  shape(styled("X"), style("N", "", DEFAULT)),
  // A paragraph that names a style Word surely has does not take the default style.
  shape(styled("S"), style("S", "") + style("N", `<w:pPr>${numPr("1", "0")}</w:pPr>`, DEFAULT)),
  shape(
    styled("S"),
    style("S", "", ' w:type="character"') + style("S", "") + style("N", "", DEFAULT),
  ),
  shape(
    styled("S"),
    numbered("S", "1"),
    overridden('<w:lvlOverride w:ilvl="0"><w:startOverride w:val="3"/></w:lvlOverride>'),
  ),
  shape(
    styled("S"),
    numbered("S", "01"),
    decimals(level("0", "decimal", "S")).replace('w:numId="1"', 'w:numId="01"'),
  ),
  shape(styled("S"), numbered("S", "1", "01"), decimals(level("01", "decimal", "S"))),
  // mammoth drops a level without an index where another says "0", so it links nothing.
  shape(
    styled("S"),
    numbered("S", "1"),
    list("S") +
      definition(
        "2",
        level("0", "decimal", "T") +
          '<w:lvl><w:numFmt w:val="bullet"/><w:pStyle w:val="S"/></w:lvl>',
      ),
  ),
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

  it("reads the strict namespace the same way", async () => {
    const strict = differsIn(STRICT);
    assert.deepEqual(await Promise.all([...DIFFERENT, ...ALIKE].map(strict)), [
      ...DIFFERENT.map(() => true),
      ...ALIKE.map(() => false),
    ]);
  });

  it("reads nothing from an absent numbering part", () => {
    assert.equal(
      hasStyleNumberingDifference({
        paragraphs: [],
        styles: [],
        numbering: EMPTY_NUMBERING,
        defaultsNumbered: false,
      }),
      false,
    );
  });
});

const NUMBERED_STYLE = `<w:styles xmlns:w="${MAIN}">${numbered("S", "1")}</w:styles>`;
const numberingPart = (inside: string): string =>
  `<w:numbering xmlns:w="${MAIN}">${inside}</w:numbering>`;

const notes = (kind: string, inside: string): string =>
  `<w:${kind}s xmlns:w="${MAIN}"><w:${kind} w:id="1">${inside}</w:${kind}></w:${kind}s>`;
const STYLE_PARTS = {
  "word/styles.xml": NUMBERED_STYLE,
  "word/numbering.xml": numberingPart(list()),
};
const outcome = (read: Promise<unknown>): Promise<string> =>
  read.then(
    () => "read",
    (error: unknown) => (error instanceof Error ? error.message : "?"),
  );

describe("readDocument on a paragraph numbered by its style", () => {
  it("looks at paragraphs in footnotes and endnotes, not comments", () =>
    inFolder(async (folder) => {
      const read = await Promise.all(
        ["footnote", "endnote", "comment"].map(async (kind) => {
          const file = await wordWith(folder, paragraph(""), {
            ...STYLE_PARTS,
            [`word/${kind}s.xml`]: notes(kind, styled("S")),
          });
          return outcome(readDocumentText(file));
        }),
      );
      assert.deepEqual(
        read.map((message) => message.includes(STYLE_NUMBERING_MESSAGE)),
        [true, true, false],
      );
    }));

  it("refuses numbering or a style in the document's paragraph defaults", () =>
    inFolder(async (folder) => {
      const defaultStyle = `<w:docDefaults><w:pPrDefault><w:pPr><w:pStyle w:val="S"/></w:pPr></w:pPrDefault></w:docDefaults>${numbered("S", "1")}`;
      const files = await Promise.all(
        [
          [DEFAULTS_NUMBERED, list()],
          [defaultStyle, list("S")],
        ].map(([styles, numbering]) =>
          wordWith(folder, paragraph(""), {
            "word/styles.xml": `<w:styles xmlns:w="${MAIN}">${styles}</w:styles>`,
            "word/numbering.xml": numberingPart(numbering ?? ""),
          }),
        ),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(STYLE_NUMBERING_MESSAGE)),
        ),
      );
    }));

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

const COMPATIBILITY = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const unwrapping = (properties: string): string =>
  `<w:p><w:pPr xmlns:mc="${COMPATIBILITY}" xmlns:x="urn:future" mc:Ignorable="x" mc:ProcessContent="x:wrap">` +
  `${properties}</w:pPr><w:r><w:t>出張</w:t></w:r></w:p>`;

describe("readDocumentText on properties Word unwraps from a compatibility wrapper", () => {
  const cases = [
    // Word reads the numbered style mammoth cannot see.
    unwrapping('<x:wrap><w:pStyle w:val="S"/></x:wrap>'),
    // Word may take numbering away where mammoth keeps it.
    unwrapping(`<w:pStyle w:val="S"/><x:wrap>${numPr("0")}</x:wrap>`),
  ];
  it("refuses the story before comparing numbering", () =>
    inFolder(async (folder) => {
      const files = await Promise.all(
        cases.map((body) =>
          wordWith(folder, body, {
            "word/styles.xml": NUMBERED_STYLE,
            "word/numbering.xml": numberingPart(list("S")),
          }),
        ),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(COMPATIBILITY_RULE_MESSAGE)),
        ),
      );
    }));

  it("refuses a wrapper in every note story and in the numbering part", () =>
    inFolder(async (folder) => {
      const wrapper = `xmlns:mc="${COMPATIBILITY}" xmlns:x="urn:future" mc:Ignorable="x" mc:ProcessContent="x:wrap"`;
      const stories = ["footnote", "endnote", "comment"].map((kind) => ({
        [`word/${kind}s.xml`]: notes(kind, unwrapping("<x:wrap/>")),
      }));
      const numbering = { "word/numbering.xml": `<w:numbering xmlns:w="${MAIN}" ${wrapper}/>` };
      const files = await Promise.all(
        [...stories, numbering].map((parts) => wordWith(folder, paragraph(""), parts)),
      );
      const messages = await Promise.all(files.map((file) => outcome(readDocumentText(file))));
      assert.deepEqual(
        messages.map((message) => [
          message.includes(COMPATIBILITY_RULE_MESSAGE),
          message.includes(SETTINGS_ALTERNATE_MESSAGE),
        ]),
        [
          [true, false],
          [true, false],
          [true, false],
          [false, true],
        ],
      );
    }));
});

const PARAGRAPHS =
  paragraph(`<w:pStyle w:val="A"/><w:pStyle w:val="B"/>${numPr("2", "1")}${numPr("3", "4")}`) +
  paragraph(`<w:pStyle w:val="A"/>${numPr("2", "1")}`) +
  '<w:p><w:r><w:rPr><w:pStyle w:val="C"/><w:numPr><w:numId w:val="9"/></w:numPr></w:rPr></w:r></w:p>';

const STYLES =
  style(
    "A",
    `<w:name w:val="second"/><w:basedOn w:val="B"/><w:rPr>${numPr("1", "0")}</w:rPr>`,
    ' w:type="paragraph" w:default="0"',
  ) +
  style("B", '<w:pPr><x:numPr><x:numId x:val="1"/></x:numPr></w:pPr>', ' w:default="true"') +
  `<w:x>${style("C", "")}</w:x>`;

const NUMBERING =
  definition(
    "1",
    '<w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:numFmt w:val="decimal"/><w:pStyle w:val="S"/><w:pStyle w:val="T"/></w:lvl>' +
      '<x:lvl x:ilvl="1"><x:numFmt x:val="bullet"/></x:lvl><w:numStyleLink w:val="L"/><w:numStyleLink w:val="M"/>',
  ) +
  '<w:num w:numId="1"><w:abstractNumId w:val="1"/><w:abstractNumId w:val="2"/>' +
  '<w:lvlOverride w:ilvl="2"><w:lvl w:ilvl="5"/></w:lvlOverride></w:num>';

describe("the parts read for numbering", () => {
  it("reads each paragraph's first style and numbering, once", async () => {
    const story = await readWordTree(
      `<w:document xmlns:w="${MAIN}"><w:body>${PARAGRAPHS}</w:body></w:document>`,
    );
    assert.deepEqual(paragraphNumberings(story), [
      { style: "A", numId: "2", ilvl: "1" },
      { style: undefined, numId: undefined, ilvl: undefined },
    ]);
  });

  it("reads the styles under the root and only their paragraph numbering", async () => {
    const tree = await readWordTree(
      `<w:styles xmlns:w="${MAIN}" xmlns:x="${FOREIGN}">${STYLES}</w:styles>`,
    );
    assert.deepEqual(styleEntries(tree), [
      {
        id: "A",
        type: "paragraph",
        name: "A",
        isDefault: false,
        basedOn: ["B"],
        numbering: undefined,
      },
      { id: "B", type: undefined, name: "B", isDefault: true, basedOn: [], numbering: undefined },
    ]);
  });

  it("reads the first of each in a definition and an override at its own index", async () => {
    const tree = await readWordTree(
      `<w:numbering xmlns:w="${MAIN}" xmlns:x="${FOREIGN}">${NUMBERING}</w:numbering>`,
    );
    assert.deepEqual(numberingModel(tree), {
      abstracts: [
        {
          id: "1",
          styleLink: "L",
          levels: [{ index: "0", ordered: false, format: "bullet", style: "S" }],
        },
      ],
      instances: [
        {
          id: "1",
          abstractId: "1",
          overrides: [{ index: "2", ordered: true, format: undefined, style: undefined }],
        },
      ],
    });
  });
});
