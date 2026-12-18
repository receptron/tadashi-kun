import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { styleScripts, stylesReachingText } from "../src/core/wordStyleScripts.js";
import { STYLED_SCRIPT_MESSAGE } from "../src/core/wordStyles.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const SUPER = '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>';
const style = (type: string, id: string, inside = SUPER, extra = ""): string =>
  `<w:style w:type="${type}" w:styleId="${id}"${extra}><w:name w:val="${id}"/>${inside}</w:style>`;
const styles = (inside: string, namespace = MAIN): string =>
  `<w:styles xmlns:w="${namespace}">${inside}</w:styles>`;
const scriptsOf = async (inside: string, namespace = MAIN) =>
  styleScripts(await readWordTree(styles(inside, namespace)));

describe("styleScripts", () => {
  it("names a character style with a script, and every character style based on it", async () => {
    const chain = [
      style("character", "FootnoteReference"),
      style("character", "Mine", '<w:basedOn w:val="FootnoteReference"/>'),
      style("character", "Plain", "<w:rPr><w:b/></w:rPr>"),
    ].join("");
    const found = await scriptsOf(chain);
    assert.deepEqual(found, { everywhere: false, characterStyles: ["FootnoteReference", "Mine"] });
    assert.deepEqual(await scriptsOf(chain, STRICT), found);
  });

  it("reads subscript alike, but not a baseline or a cycle of bases", async () => {
    const sub = style("character", "Sub", '<w:rPr><w:vertAlign w:val="subscript"/></w:rPr>');
    assert.deepEqual((await scriptsOf(sub)).characterStyles, ["Sub"]);
    const flat = style("character", "Flat", '<w:rPr><w:vertAlign w:val="baseline"/></w:rPr>');
    const loop = [
      style("character", "A", '<w:basedOn w:val="B"/>'),
      style("character", "B", '<w:basedOn w:val="A"/>'),
    ].join("");
    assert.deepEqual(await scriptsOf(flat + loop), { everywhere: false, characterStyles: [] });
  });

  it("counts a script that reaches more than the runs naming a style as reaching everything", async () => {
    const broad = [
      style("paragraph", "P"),
      style("table", "T"),
      style("numbering", "N"),
      style("character", "D", SUPER, ' w:default="1"'),
      style("character", ""),
      `<w:docDefaults><w:rPrDefault>${SUPER}</w:rPrDefault></w:docDefaults>`,
    ];
    const found = await Promise.all(broad.map((inside) => scriptsOf(inside)));
    assert.deepEqual(
      found.map(({ everywhere }) => everywhere),
      broad.map(() => true),
    );
    const placed = [
      `<w:x>${style("character", "Nested")}</w:x>`,
      `${style("character", "Before")}<w:docDefaults><w:rPrDefault>${SUPER}</w:rPrDefault></w:docDefaults>`,
    ];
    const late = await Promise.all(placed.map((inside) => scriptsOf(inside)));
    assert.deepEqual(
      late.map(({ everywhere }) => everywhere),
      [true, true],
    );
    const off = await scriptsOf(style("character", "D", SUPER, ' w:default="0"'));
    assert.deepEqual(off, { everywhere: false, characterStyles: ["D"] });
  });
});

const NOTE_MARK = '<w:footnoteReference w:id="1"/>';
const run = (inside: string, id = "X"): string =>
  `<w:r><w:rPr><w:rStyle w:val="${id}"/></w:rPr>${inside}</w:r>`;
const reachedBy = async (body: string): Promise<string[]> =>
  stylesReachingText(
    await readWordTree(
      `<w:document xmlns:w="${MAIN}"><w:body><w:p>${body}</w:p></w:body></w:document>`,
    ),
  );

describe("stylesReachingText", () => {
  it("leaves out a run that holds only a note's reference mark", async () => {
    const marks = [
      NOTE_MARK,
      '<w:endnoteReference w:id="1"/>',
      "<w:footnoteRef/>",
      "<w:endnoteRef/>",
      "",
    ];
    const found = await Promise.all(marks.map((inside) => reachedBy(run(inside))));
    assert.deepEqual(
      found,
      marks.map(() => []),
    );
  });

  it("names the style of a run with anything else, and a style written anywhere but a run", async () => {
    const bodies = [
      run("<w:t>2</w:t>"),
      run(`${NOTE_MARK}<w:t>2</w:t>`),
      run("<w:tab/>"),
      `<w:pPr><w:rPr><w:rStyle w:val="X"/></w:rPr></w:pPr>${run(NOTE_MARK, "Y")}`,
      `<w:r><w:rPr><w:rPrChange><w:rPr><w:rStyle w:val="X"/></w:rPr></w:rPrChange></w:rPr>${NOTE_MARK}</w:r>`,
    ];
    const found = await Promise.all(bodies.map((body) => reachedBy(body)));
    assert.deepEqual(
      found,
      bodies.map(() => ["X"]),
    );
  });
});

const NOTE_STYLES = styles(
  [
    style("character", "FootnoteReference"),
    style("character", "Mine", '<w:basedOn w:val="FootnoteReference"/>'),
  ].join(""),
);
const FOOTNOTES = (inside: string): string =>
  `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1"><w:p>${inside}<w:r><w:t>注の本文</w:t></w:r></w:p></w:footnote></w:footnotes>`;
const BODY = (inside: string): string => `<w:p><w:r><w:t>第1条 出張</w:t></w:r>${inside}</w:p>`;

describe("readDocumentText on a style with a script", () => {
  it("reads a document whose superscript style marks only its note references", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, BODY(run(NOTE_MARK, "FootnoteReference")), {
        "word/styles.xml": NOTE_STYLES,
        "word/footnotes.xml": FOOTNOTES(run("<w:footnoteRef/>", "FootnoteReference")),
      });
      const text = await readDocumentText(file);
      assert.match(text, /第1条 出張/);
      assert.match(text, /注の本文/);
    }));

  it("refuses when the style, or one based on it, is on text in any part", () =>
    inFolder(async (folder) => {
      const files = await Promise.all(
        [
          [BODY(run("<w:t>2</w:t>", "FootnoteReference")), FOOTNOTES("")],
          [BODY(run("<w:t>2</w:t>", "Mine")), FOOTNOTES("")],
          [BODY(""), FOOTNOTES(run("<w:t>2</w:t>", "Mine"))],
        ].map(([body, notes]) =>
          wordWith(folder, body, { "word/styles.xml": NOTE_STYLES, "word/footnotes.xml": notes }),
        ),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(STYLED_SCRIPT_MESSAGE)),
        ),
      );
    }));

  it("refuses as well when a numbering part is read after the styles", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, BODY(run("<w:t>2</w:t>", "FootnoteReference")), {
        "word/styles.xml": NOTE_STYLES,
        "word/numbering.xml": `<w:numbering xmlns:w="${MAIN}"/>`,
      });
      await assert.rejects(readDocumentText(file), refusesWith(STYLED_SCRIPT_MESSAGE));
    }));

  it("reads past an unused character style, but not an unused paragraph style", () =>
    inFolder(async (folder) => {
      const unused = await wordWith(folder, BODY(""), { "word/styles.xml": NOTE_STYLES });
      assert.match(await readDocumentText(unused), /第1条 出張/);
      const paragraph = await wordWith(folder, BODY(""), {
        "word/styles.xml": styles(style("paragraph", "P")),
      });
      await assert.rejects(readDocumentText(paragraph), refusesWith(STYLED_SCRIPT_MESSAGE));
    }));
});
