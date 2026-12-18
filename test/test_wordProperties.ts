import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  hasRepeatedProperties,
  READ_ONCE,
  REPEATED_PROPERTIES_MESSAGE,
} from "../src/core/wordProperties.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, W14, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const MC = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
const OTHER = 'xmlns:o="http://example.com/other"';

const repeats = async (body: string, namespace = MAIN): Promise<boolean> =>
  hasRepeatedProperties(
    await readWordTree(`<w:root xmlns:w="${namespace}" ${W14} ${MC} ${OTHER}>${body}</w:root>`),
  );

// The table's spelling as a tag: w14: and mc: as they are, anything else in the main namespace.
const tag = (key: string): string => (key.includes(":") ? key : `w:${key}`);
const element = (key: string, inside: string): string => `<${tag(key)}>${inside}</${tag(key)}>`;
const under = (parentPath: string, inside: string): string =>
  parentPath
    .split(">")
    .filter((key) => key !== "*")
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

  it("reads the strict namespace alike, even mixed with the usual one", async () => {
    assert.equal(await repeats("<w:p><w:pPr/><w:pPr/></w:p>", STRICT), true);
    const mixed = `<w:p xmlns:s="${STRICT}"><w:pPr/><s:pPr/></w:p>`;
    assert.equal(await repeats(mixed), true);
  });
});

describe("hasRepeatedProperties on tracked changes and alternate content", () => {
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

  it("counts the first fallback's content with the parent, as mammoth reads it", async () => {
    const alternate = (choice: string, fallback: string): string =>
      `<mc:AlternateContent><mc:Choice>${choice}</mc:Choice><mc:Fallback>${fallback}</mc:Fallback></mc:AlternateContent>`;
    const format = "<w:numFmt/>";
    const cases: [string, boolean][] = [
      [`<w:lvl>${format}${alternate(format, format)}</w:lvl>`, true],
      [`<w:lvl>${alternate(format, format)}${format}</w:lvl>`, true],
      [`<w:lvl>${alternate(format, format)}</w:lvl>`, false],
      [`<w:lvl>${alternate(format.repeat(2), format)}</w:lvl>`, false],
      [alternate("<w:p><w:pPr/><w:pPr/></w:p>", ""), false],
      ["<w:p><w:pPr/><w:hyperlink><mc:Fallback><w:pPr/></mc:Fallback></w:hyperlink></w:p>", false],
      [
        `<w:lvl>${alternate("", `<mc:AlternateContent><mc:Fallback>${format}</mc:Fallback></mc:AlternateContent>${format}`)}</w:lvl>`,
        true,
      ],
      ["<mc:AlternateContent><mc:Fallback/><mc:Fallback/></mc:AlternateContent>", true],
    ];
    const found = await Promise.all(cases.map(([body]) => repeats(body)));
    assert.deepEqual(
      found,
      cases.map(([, expected]) => expected),
    );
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
const READ_ONCE_CALL =
  /(?:firstOrEmpty|first)\("(w|wordml|mc):([A-Za-z]+)"\)|readStyle\(element, "w:([A-Za-z]+)"/g;
const PREFIXES: Record<string, string> = { w: "", wordml: "w14:", mc: "mc:" };

describe("READ_ONCE against mammoth's readers", () => {
  it("names every element mammoth reads only once, apart from the one checked elsewhere", () => {
    const named = Array.from(mammothSource().matchAll(READ_ONCE_CALL)).map(
      ([, prefix = "w", local, styleTag]) => `${PREFIXES[prefix] ?? "?"}${styleTag ?? local}`,
    );
    const listed = pairs.map(({ child }) => child);
    assert.deepEqual(
      [...new Set(named)].filter((name) => name !== "sdtContent").sort(),
      [...new Set(listed)].sort(),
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
