import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import JSZip from "jszip";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  hasRepeatedProperties,
  READ_ONCE,
  REPEATED_PROPERTIES_MESSAGE,
} from "../src/core/wordProperties.js";
import { SETTINGS_ALTERNATE_MESSAGE } from "../src/core/wordSettingsAlternates.js";
import { HIDDEN_STYLE_MESSAGE, HIDDEN_TEXT_MESSAGE } from "../src/core/wordHidden.js";
import { SHAPE_TEXT_MESSAGE } from "../src/core/wordShapes.js";
import { CDATA_MESSAGE, readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, W14, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const MC = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const WP = 'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';
const OTHER = 'xmlns:o="http://example.com/other"';

const repeats = async (body: string, namespace = MAIN): Promise<boolean> =>
  hasRepeatedProperties(
    await readWordTree(
      `<w:root xmlns:w="${namespace}" ${W14} ${MC} ${WP} ${OTHER}>${body}</w:root>`,
    ),
  );

// The table's spelling as a tag: w14: and mc: as they are, anything else in the main namespace.
const tag = (key: string): string => (key.includes(":") ? key : `w:${key}`);
const element = (key: string, inside: string): string => `<${tag(key)}>${inside}</${tag(key)}>`;
const under = (parentPath: string, inside: string): string =>
  parentPath
    .split(">")
    .filter((key) => key !== "*" && key !== "(root)")
    .reduceRight((held, key) => element(key, held), inside);
const pairs = [...READ_ONCE].flatMap(([parent, children]) =>
  [...children].map((child) => ({ parent, child })),
);

describe("hasRepeatedProperties on every pair mammoth reads once", () => {
  it("finds a second copy under the parent mammoth reads it from", async () => {
    const found = await Promise.all(
      pairs.map(({ parent, child }) => repeats(under(parent, `<${tag(child)}/>`.repeat(2)))),
    );
    assert.deepEqual(
      found,
      pairs.map(() => true),
    );
  });

  it("leaves one copy, and two copies under an element mammoth does not read, alone", async () => {
    const once = await Promise.all(
      pairs.map(({ parent, child }) => repeats(under(parent, `<${tag(child)}/>`))),
    );
    const elsewhere = await Promise.all(
      pairs.map(({ child }) => repeats(element("unread", `<${tag(child)}/>`.repeat(2)))),
    );
    assert.deepEqual(
      [...once, ...elsewhere],
      [...pairs, ...pairs].map(() => false),
    );
  });
});

describe("hasRepeatedProperties where the parent decides", () => {
  it("leaves repeats that Word may write and mammoth never reads alone", async () => {
    const unread = [
      "<w:sdt><w:sdtEndPr><w:rPr/><w:rPr/></w:sdtEndPr></w:sdt>",
      "<w:fldChar><w:ffData><w:name/><w:name/></w:ffData></w:fldChar>",
      "<w:tr><w:trPr><w:jc/><w:jc/></w:trPr></w:tr>",
      "<w:r><w:rPr><w:del/><w:del/></w:rPr></w:r>",
      "<w:p><w:pPr><w:rPr><w:b/><w:b/></w:rPr></w:pPr></w:p>",
      "<w:style><w:rPr><w:b/><w:b/></w:rPr><w:tblStylePr/><w:tblStylePr/></w:style>",
      "<w:p><w:del/><w:del/></w:p>",
      "<w:p><o:pPr/><o:pPr/></w:p>",
    ];
    const found = await Promise.all(unread.map((body) => repeats(body)));
    assert.deepEqual(
      found,
      unread.map(() => false),
    );
  });

  it("finds a repeat of a name mammoth reads once under more than one parent, under each", async () => {
    const shared = [
      "<w:p><w:pPr><w:rPr><w:del/><w:del/></w:rPr></w:pPr></w:p>",
      "<w:tr><w:trPr><w:del/><w:del/></w:trPr></w:tr>",
      "<w:p><w:pPr><w:pStyle/><w:pStyle/></w:pPr></w:p>",
      "<w:lvl><w:pStyle/><w:pStyle/></w:lvl>",
      "<w:p><w:pPr><w:numPr/><w:numPr/></w:pPr></w:p>",
      "<w:style><w:pPr><w:numPr/><w:numPr/></w:pPr></w:style>",
      "<w:style><w:pPr><w:numPr><w:numId/><w:numId/></w:numPr></w:pPr></w:style>",
    ];
    const found = await Promise.all(shared.map((body) => repeats(body)));
    assert.deepEqual(
      found,
      shared.map(() => true),
    );
  });

  it("reads both spellings of an image's description under both kinds of drawing", async () => {
    const strict = "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing";
    const frames = ["inline", "anchor"].map(
      (frame) => `<s:${frame} xmlns:s="${strict}"><s:docPr/><wp:docPr/></s:${frame}>`,
    );
    const found = await Promise.all(frames.map((body) => repeats(body)));
    assert.deepEqual(found, [true, true]);
  });

  it("finds a second copy with other settings between them, but not one in a sibling", async () => {
    assert.equal(await repeats("<w:r><w:rPr><w:b/><w:i/><w:b/></w:rPr></w:r>"), true);
    const apart = "<w:r><w:rPr><w:b/></w:rPr></w:r><w:r><w:rPr><w:b/></w:rPr></w:r>";
    assert.equal(await repeats(apart), false);
  });

  it("reads the strict namespace alike, even mixed with the usual one", async () => {
    assert.equal(await repeats("<w:p><w:pPr/><w:pPr/></w:p>", STRICT), true);
    const mixed = `<w:p xmlns:s="${STRICT}"><w:pPr/><s:pPr/></w:p>`;
    assert.equal(await repeats(mixed), true);
  });
});

describe("hasRepeatedProperties on tracked changes and part roots", () => {
  it("does not look into the earlier properties a tracked change keeps", async () => {
    const kept = "<w:pPrChange><w:pPr><w:rPr><w:del/><w:del/></w:rPr></w:pPr></w:pPrChange>";
    assert.equal(await repeats(`<w:p><w:pPr>${kept}</w:pPr></w:p>`), false);
    assert.equal(await repeats("<w:otherChange><w:p><w:pPr/><w:pPr/></w:p></w:otherChange>"), true);
  });

  it("looks into a part whose root only looks like a tracked change", async () => {
    const level = "<w:abstractNum><w:lvl><w:numFmt/><w:numFmt/></w:lvl></w:abstractNum>";
    const part = `<w:rPrChange xmlns:w="${MAIN}">${level}</w:rPrChange>`;
    assert.equal(hasRepeatedProperties(await readWordTree(part)), true);
  });

  it("reads the main part's first body whatever its root is called", async () => {
    const bodies = `<w:other xmlns:w="${MAIN}"><w:body/><w:body/></w:other>`;
    assert.equal(hasRepeatedProperties(await readWordTree(bodies)), true);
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
const mammothSource = (): string =>
  readdirSync(MAMMOTH_DOCX)
    .filter((file) => file.endsWith(".js"))
    .map((file) => readFileSync(path.join(MAMMOTH_DOCX, file), "utf8"))
    .join("\n");
const LITERAL_CALL = /(?:firstOrEmpty|first)\("([a-z0-9]+):([A-Za-z0-9]+)"\)/g;
const STYLE_CALL = /readStyle\([^,()]+, "w:([A-Za-z0-9]+)"/g;
const PREFIXES: Record<string, string> = { w: "", wordml: "w14:", mc: "mc:", wp: "wp:" };
// A link on an image, which the compared layout drops, and the one left to the content control check.
const NOT_TEXT = new Set(["a:hlinkClick", "w:sdtContent"]);
// Where calls and pairs differ: the number id is read under a paragraph's and a style's numbering,
// the fallback when a part is read and when the body reader meets it, and one image reader serves
// both inline and anchored images.
const CALLS_BY_NAME: Record<string, number> = { numId: 2, "mc:Fallback": 2, "wp:docPr": 1 };
// The reader version the pairs were read from; on an upgrade, read its readers again.
const REVIEWED_MAMMOTH = "1.13.1";

// Written out apart from READ_ONCE, so a pair moved to another parent fails here.
const EXPECTED_PAIRS = [
  ...["(root)>body", "*>p>pPr", "p>pPr>rPr", "p>pPr>pStyle", "p>pPr>jc", "p>pPr>numPr"],
  ...["p>pPr>ind", "pPr>rPr>del", "pPr>numPr>ilvl", "pPr>numPr>numId", "*>r>rPr"],
  ...["r>rPr>rStyle", "r>rPr>sz", "r>rPr>vertAlign", "r>rPr>rFonts", "r>rPr>b", "r>rPr>u"],
  ...["r>rPr>i", "r>rPr>strike", "r>rPr>caps", "r>rPr>smallCaps", "r>rPr>highlight"],
  ...["*>tbl>tblPr", "tbl>tblPr>tblStyle", "*>tr>trPr", "tr>trPr>del", "tr>trPr>tblHeader"],
  ...["*>tc>tcPr", "tc>tcPr>gridSpan", "tc>tcPr>vMerge", "*>sdt>sdtPr", "sdt>sdtPr>w14:checkbox"],
  ...["sdtPr>w14:checkbox>w14:checked", "*>fldChar>ffData", "fldChar>ffData>checkBox"],
  ...["ffData>checkBox>checked", "ffData>checkBox>default", "*>style>name", "*>style>pPr"],
  ...["style>pPr>numPr", "*>lvl>numFmt", "*>lvl>pStyle", "*>abstractNum>numStyleLink"],
  ...["*>num>abstractNumId", "*>mc:AlternateContent>mc:Fallback"],
  ...["*>wp:inline>wp:docPr", "*>wp:anchor>wp:docPr"],
];

describe("READ_ONCE against mammoth's readers", () => {
  it("holds the pairs mammoth reads once, each under its own parent", () => {
    assert.deepEqual(
      pairs.map(({ parent, child }) => `${parent}>${child}`).sort(),
      [...EXPECTED_PAIRS].sort(),
    );
  });

  it("has one pair for each place mammoth reads an element once", () => {
    const source = mammothSource();
    const literal = Array.from(source.matchAll(LITERAL_CALL)).map(
      ([, prefix, local]) => `${prefix}:${local}`,
    );
    const unknown = literal.filter(
      (name) => !NOT_TEXT.has(name) && PREFIXES[name.split(":")[0] ?? ""] === undefined,
    );
    assert.deepEqual(unknown, []);
    const named = [
      ...literal
        .filter((name) => !NOT_TEXT.has(name))
        .map((name) => {
          const [prefix = "", local = ""] = name.split(":");
          return `${PREFIXES[prefix] ?? ""}${local}`;
        }),
      ...Array.from(source.matchAll(STYLE_CALL)).map(([, local = ""]) => local),
    ];
    const calls = (list: string[]): Record<string, number> =>
      list.reduce<Record<string, number>>(
        (counts, name) => ({ ...counts, [name]: (counts[name] ?? 0) + 1 }),
        {},
      );
    const listed = calls(pairs.map(({ child }) => child));
    const expected = Object.fromEntries(
      Object.entries(listed).map(([name, count]) => [name, CALLS_BY_NAME[name] ?? count]),
    );
    assert.deepEqual(calls(named), expected);
  });

  it("was read from the mammoth version installed", () => {
    const manifest: unknown = JSON.parse(
      readFileSync(path.join(MAMMOTH_DOCX, "..", "..", "package.json"), "utf8"),
    );
    const version =
      typeof manifest === "object" && manifest !== null && "version" in manifest
        ? manifest.version
        : undefined;
    assert.equal(
      version,
      REVIEWED_MAMMOTH,
      "mammoth changed: read its readers again and update READ_ONCE",
    );
  });

  it("reads no other element once through a name it works out", () => {
    const computed = Array.from(mammothSource().matchAll(/first(?:OrEmpty)?\(([^")][^)]*)\)/g));
    assert.deepEqual(
      computed.map(([, argument]) => argument),
      ["styleTagName"],
    );
  });
});

const CELL_SPANNING_TWICE =
  '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid><w:tr><w:tc><w:tcPr/><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p/>';
const checkedTwice = (first: string, second: string): string =>
  `<w:p><w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${first}"/><w14:checked w14:val="${second}"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:t>☒</w:t></w:r></w:sdtContent></w:sdt></w:p>`;
const TEXT = "<w:p><w:r><w:t>本文</w:t></w:r></w:p>";
const REPEATED_PARAGRAPH = "<w:p><w:pPr/><w:pPr/><w:r><w:t>注</w:t></w:r></w:p>";

describe("readDocumentText on repeated settings in the body", () => {
  it("stops a cell that gives its span only in a second block, and a box checked twice", () =>
    inFolder(async (folder) => {
      const bodies = [CELL_SPANNING_TWICE, checkedTwice("0", "1"), checkedTwice("1", "0")];
      const files = await Promise.all(bodies.map((body) => wordWith(folder, body)));
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(REPEATED_PROPERTIES_MESSAGE)),
        ),
      );
    }));
});

describe("readDocumentText on alternate content in styles and list numbering", () => {
  it("stops either part holding alternate content, even as its root", () =>
    inFolder(async (folder) => {
      const level = '<w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>';
      const alternate = `<mc:AlternateContent ${MC}><mc:Choice/><mc:Fallback>${level}</mc:Fallback></mc:AlternateContent>`;
      const parts: [string, string][] = [
        ["word/styles.xml", `<w:styles xmlns:w="${MAIN}">${alternate}</w:styles>`],
        [
          "word/numbering.xml",
          `<w:numbering xmlns:w="${MAIN}"><w:abstractNum>${alternate}</w:abstractNum></w:numbering>`,
        ],
        [
          "word/numbering.xml",
          `<mc:Choice ${MC} xmlns:w="${MAIN}"><w:abstractNum>${level}</w:abstractNum></mc:Choice>`,
        ],
        [
          "word/styles.xml",
          `<w:styles xmlns:w="${MAIN}" ${MC}><w:style><w:name/><w:name/></w:style><mc:AlternateContent/></w:styles>`,
        ],
        [
          "word/numbering.xml",
          `<w:numbering xmlns:w="${MAIN}" ${MC}><w:abstractNum><w:lvl><w:numFmt/><w:numFmt/></w:lvl><mc:AlternateContent/></w:abstractNum></w:numbering>`,
        ],
      ];
      const files = await Promise.all(
        parts.map(([name, xml]) => wordWith(folder, TEXT, { [name]: xml })),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(SETTINGS_ALTERNATE_MESSAGE)),
        ),
      );
    }));

  it("still reads styles and numbering written the usual way", () =>
    inFolder(async (folder) => {
      const numbering = `<w:numbering xmlns:w="${MAIN}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl></w:abstractNum></w:numbering>`;
      const file = await wordWith(folder, TEXT, { "word/numbering.xml": numbering });
      assert.equal(await readDocumentText(file), "本文");
    }));
});

describe("readDocumentText on repeated settings in the other parts", () => {
  it("stops notes, comments, styles and list numbering that repeat a setting", () =>
    inFolder(async (folder) => {
      const parts: Record<string, string> = {
        "word/footnotes.xml": `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${REPEATED_PARAGRAPH}</w:footnote></w:footnotes>`,
        "word/endnotes.xml": `<w:endnotes xmlns:w="${MAIN}"><w:endnote w:id="1">${REPEATED_PARAGRAPH}</w:endnote></w:endnotes>`,
        "word/comments.xml": `<w:comments xmlns:w="${MAIN}"><w:comment w:id="1">${REPEATED_PARAGRAPH}</w:comment></w:comments>`,
        "word/styles.xml": `<w:styles xmlns:w="${MAIN}"><w:style w:type="paragraph" w:styleId="X"><w:name w:val="a"/><w:name w:val="b"/></w:style></w:styles>`,
        "word/numbering.xml": `<w:numbering xmlns:w="${MAIN}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum></w:numbering>`,
      };
      const files = await Promise.all(
        Object.entries(parts).map(([name, xml]) => wordWith(folder, TEXT, { [name]: xml })),
      );
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(REPEATED_PROPERTIES_MESSAGE)),
        ),
      );
    }));
});

const HIDDEN = "<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>隠し</w:t></w:r></w:p>";
const CDATA = "<w:p><w:r><w:t><![CDATA[字]]></w:t></w:r></w:p>";
const SHAPE =
  '<w:p><w:r><w:pict><v:shapetype xmlns:v="urn:schemas-microsoft-com:vml"><v:textpath string="禁止"/></v:shapetype></w:pict></w:r></w:p>';
const HIDDEN_STYLE = `<w:styles xmlns:w="${MAIN}"><w:style w:type="paragraph" w:styleId="X"><w:rPr><w:vanish/></w:rPr></w:style></w:styles>`;
const REPEATED_STYLE = HIDDEN_STYLE.replace(
  "<w:rPr>",
  '<w:name w:val="a"/><w:name w:val="b"/><w:rPr>',
);

describe("readDocumentText when a repeat meets another refusal", () => {
  it("names the other problem when it is alone, so the order below is the one tested", () =>
    inFolder(async (folder) => {
      const alone: [string, Record<string, string>, string][] = [
        [HIDDEN, {}, HIDDEN_TEXT_MESSAGE],
        [CDATA, {}, CDATA_MESSAGE],
        [SHAPE, {}, SHAPE_TEXT_MESSAGE],
        [TEXT, { "word/styles.xml": HIDDEN_STYLE }, HIDDEN_STYLE_MESSAGE],
      ];
      await Promise.all(
        alone.map(async ([body, parts, message]) =>
          assert.rejects(
            readDocumentText(await wordWith(folder, body, parts)),
            refusesWith(message),
          ),
        ),
      );
    }));

  it("names the repeat first, in the body and in styles", () =>
    inFolder(async (folder) => {
      const together: [string, Record<string, string>][] = [
        [REPEATED_PARAGRAPH + HIDDEN, {}],
        [REPEATED_PARAGRAPH + CDATA, {}],
        [REPEATED_PARAGRAPH + SHAPE, {}],
        [TEXT, { "word/styles.xml": REPEATED_STYLE }],
      ];
      await Promise.all(
        together.map(async ([body, parts]) =>
          assert.rejects(
            readDocumentText(await wordWith(folder, body, parts)),
            refusesWith(REPEATED_PROPERTIES_MESSAGE),
          ),
        ),
      );
    }));
});

const LISTS_TYPE =
  '<Override PartName="/word/lists.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>';
const NUMBERING_RELATIONSHIP =
  '<Relationship Id="rIdLists" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="lists.xml"/>';

// mammoth follows the main document's relationship to the numbering part before the usual name.
const withNumberingAt = async (file: string, numbering: string): Promise<void> => {
  const zip = await JSZip.loadAsync(await readFile(file));
  const relationships = (await zip.file("word/_rels/document.xml.rels")?.async("string")) ?? "";
  zip.file(
    "word/_rels/document.xml.rels",
    relationships.replace("</Relationships>", `${NUMBERING_RELATIONSHIP}</Relationships>`),
  );
  zip.file("word/lists.xml", numbering);
  const types = (await zip.file("[Content_Types].xml")?.async("string")) ?? "";
  zip.file("[Content_Types].xml", types.replace("</Types>", `${LISTS_TYPE}</Types>`));
  await writeFile(file, await zip.generateAsync({ type: "uint8array" }));
};

describe("readDocumentText on a numbering part found through its relationship", () => {
  it("checks the part the relationship names, not the usual name", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, TEXT);
      const numbering = `<w:numbering xmlns:w="${MAIN}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum></w:numbering>`;
      await withNumberingAt(file, numbering);
      await assert.rejects(readDocumentText(file), refusesWith(REPEATED_PROPERTIES_MESSAGE));
    }));
});
