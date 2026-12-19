import assert from "node:assert/strict";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import { readFile, writeFile } from "node:fs/promises";
import JSZip from "jszip";
import { contentTypeOf, plainContentTypes } from "../src/core/wordContentTypes.js";
import { readDocument } from "../src/node/readDocument.js";
import { PART_TARGET_MESSAGE, readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, MAIN_PART_TYPE, refusesWith, wordWith } from "./wordFiles.js";

const TYPES = "http://schemas.openxmlformats.org/package/2006/content-types";
const types = (inside: string): string => `<Types xmlns="${TYPES}">${inside}</Types>`;
const DEFAULTS =
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>';
const WORD = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
const STYLES_TYPE = `${WORD}styles+xml`;
const RELS_TYPE = "application/vnd.openxmlformats-package.relationships+xml";
const typedAs = (part: string, type: string): string =>
  `<Override PartName="/${part}" ContentType="${type}"/>`;
const override = (part: string): string => typedAs(part, STYLES_TYPE);

const readTypes = async (xml: string) => plainContentTypes(await readWordTree(xml));

describe("plainContentTypes", () => {
  it("reads defaults and overrides written plainly, folded as Word compares them", async () => {
    assert.deepEqual(await readTypes(types(`\n${DEFAULTS}${override("Word/S.xml")}\n`)), {
      overrides: [{ key: "/word/s.xml", type: STYLES_TYPE }],
      defaults: [
        { key: "rels", type: RELS_TYPE },
        { key: "xml", type: "application/xml" },
      ],
    });
    const upper = await readTypes(types(`<Default Extension="RELS" ContentType="${RELS_TYPE}"/>`));
    assert.equal(upper === undefined ? undefined : contentTypeOf(upper, "_rels/.rels"), RELS_TYPE);
    // U+212A KELVIN SIGN folds to k outside ASCII; package names fold in ASCII only.
    const kelvin = await readTypes(types(override("word/\u212a.xml")));
    assert.equal(kelvin === undefined ? "" : contentTypeOf(kelvin, "word/k.xml"), undefined);
    assert.deepEqual(await readTypes(types('<Default Extension="xml"/>')), {
      overrides: [],
      defaults: [{ key: "xml", type: undefined }],
    });
    assert.deepEqual(await readTypes(types("")), { overrides: [], defaults: [] });
  });
  it("finds nothing certain in any other form", async () => {
    const forms = [
      types('<Default Extension="xml" ContentType="a" Extra="1"/>'),
      types('<Other Extension="xml"/>'),
      types('<Default Extension="xml" ContentType="a">text</Default>'),
      types("text"),
      `<Types xmlns="urn:other">${DEFAULTS}</Types>`,
      `<Types xmlns="${TYPES}" x="1">${DEFAULTS}</Types>`,
      `<Other xmlns="${TYPES}"/>`,
    ];
    const read = await Promise.all(forms.map(readTypes));
    assert.deepEqual(
      read,
      forms.map(() => undefined),
    );
  });
});

describe("contentTypeOf", () => {
  const mapping = (key: string, type: string | undefined = "t") => ({ key, type });
  const listed = {
    overrides: [
      mapping("/word/s.unknown", "o"),
      mapping("/word/twice.xml"),
      mapping("/word/twice.xml"),
    ],
    defaults: [mapping("xml", "x"), mapping("rels", "r")],
  };
  it("takes the one override first, or else the one default for the extension, whatever the case", () => {
    const parts = [
      "word/s.unknown",
      "Word/S.Unknown",
      "word/document.xml",
      "_rels/.rels",
      "WORD/A.XML",
    ];
    assert.deepEqual(
      parts.map((part) => contentTypeOf(listed, part)),
      ["o", "o", "x", "r", "x"],
    );
  });
  it("gives nothing for a part with no content type, or with two", () => {
    const parts = ["word/s.bin", "word/noextension", "word/twice.xml", "word/folder.xml/"];
    assert.deepEqual(
      parts.map((part) => contentTypeOf(listed, part)),
      parts.map(() => undefined),
    );
    const twoDefaults = { overrides: [], defaults: [mapping("xml"), mapping("xml")] };
    assert.equal(contentTypeOf(twoDefaults, "word/a.xml"), undefined);
  });
});

const HEADING = '<w:p><w:pPr><w:pStyle w:val="H"/></w:pPr><w:r><w:t>X</w:t></w:r></w:p>';
const STYLES = `<w:styles xmlns:w="${MAIN}"><w:style w:type="paragraph" w:styleId="H"><w:name w:val="heading 1"/></w:style></w:styles>`;
const STYLES_LINK =
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="s.unknown"/></Relationships>';
const htmlOf = async (file: string): Promise<string> =>
  (await mammoth.convertToHtml({ path: file })).value;

describe("readDocument on the content type of each part it reads", () => {
  it("reads a part only Word can type, and refuses it untyped", () =>
    inFolder(async (folder) => {
      const at = (contentTypes: string) =>
        wordWith(folder, HEADING, {
          "word/_rels/document.xml.rels": STYLES_LINK,
          "word/s.unknown": STYLES,
          "[Content_Types].xml": contentTypes,
        });
      const untyped = await at(types(DEFAULTS + MAIN_PART_TYPE));
      assert.equal(await htmlOf(untyped), "<h1>X</h1>");
      await assert.rejects(readDocument(untyped), refusesWith(PART_TARGET_MESSAGE));
      const typed = await readDocument(
        await at(types(DEFAULTS + MAIN_PART_TYPE + override("word/s.unknown"))),
      );
      assert.equal(typed.text, "X");
      const twice = await at(
        types(DEFAULTS + MAIN_PART_TYPE + override("word/s.unknown") + override("WORD/S.UNKNOWN")),
      );
      await assert.rejects(readDocument(twice), refusesWith(PART_TARGET_MESSAGE));
      const wrongTypes = [
        '<Override PartName="/word/s.unknown"/>',
        typedAs("word/s.unknown", ""),
        typedAs("word/s.unknown", "image/png"),
        '<Default Extension="unknown" ContentType=""/>',
        '<Default Extension="unknown" ContentType="image/png"/>',
      ];
      for (const wrong of wrongTypes) {
        const file = await at(types(DEFAULTS + MAIN_PART_TYPE + wrong));
        assert.equal(await htmlOf(file), "<h1>X</h1>");
        await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE));
      }
    }));
  it("refuses a package with no content-type list, or relationship files without a type", () =>
    inFolder(async (folder) => {
      const missing = await wordWith(folder, HEADING, {});
      const zip = await JSZip.loadAsync(await readFile(missing));
      zip.remove("[Content_Types].xml");
      await writeFile(missing, await zip.generateAsync({ type: "uint8array" }));
      const untypedLinks = await wordWith(folder, HEADING, {
        "[Content_Types].xml": types('<Default Extension="xml" ContentType="application/xml"/>'),
      });
      const rels = "application/vnd.openxmlformats-package.relationships+xml";
      const untypedPackageLinks = await wordWith(folder, HEADING, {
        "[Content_Types].xml": types(
          `<Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/_rels/document.xml.rels" ContentType="${rels}"/>`,
        ),
      });
      const unusual = await wordWith(folder, HEADING, {
        "[Content_Types].xml": types(`${DEFAULTS}<Other/>`),
      });
      for (const file of [missing, untypedLinks, untypedPackageLinks, unusual])
        await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE));
    }));
});

const story = (kind: string, inside = ""): string =>
  `<w:${kind} xmlns:w="${MAIN}">${inside}</w:${kind}>`;
const roles: [string, string][] = [
  ["_rels/.rels", RELS_TYPE],
  ["word/_rels/document.xml.rels", RELS_TYPE],
  ["word/document.xml", `${WORD}document.main+xml`],
  ["word/styles.xml", STYLES_TYPE],
  ["word/numbering.xml", `${WORD}numbering+xml`],
  ["word/footnotes.xml", `${WORD}footnotes+xml`],
  ["word/endnotes.xml", `${WORD}endnotes+xml`],
  ["word/comments.xml", `${WORD}comments+xml`],
  ...["footnotes", "endnotes", "comments"].map((kind): [string, string] => [
    `word/_rels/${kind}.xml.rels`,
    RELS_TYPE,
  ]),
];
const parts = {
  "word/styles.xml": STYLES,
  "word/numbering.xml": story("numbering"),
  "word/footnotes.xml": story("footnotes"),
  "word/endnotes.xml": story("endnotes"),
  "word/comments.xml": story("comments"),
  ...Object.fromEntries(
    ["footnotes", "endnotes", "comments"].map((kind) => [
      `word/_rels/${kind}.xml.rels`,
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>',
    ]),
  ),
};
const listing = (skipped: string, main = `${WORD}document.main+xml`): string =>
  types(
    '<Default Extension="xml" ContentType="application/xml"/>' +
      roles
        .filter(([part]) => part !== skipped)
        .map(([part, type]) => typedAs(part, part === "word/document.xml" ? main : type))
        .join(""),
  );
const mainTypes = [
  `${WORD}document.main+xml`,
  `${WORD}template.main+xml`,
  "application/vnd.ms-word.document.macroEnabled.main+xml",
  "application/vnd.ms-word.template.macroEnabledTemplate.main+xml",
];

describe("readDocument on the type of each part's role", () => {
  it("needs the type of its role on each part and relationship file mammoth reads", () =>
    inFolder(async (folder) => {
      for (const main of mainTypes) {
        const whole = await wordWith(folder, HEADING, {
          ...parts,
          "[Content_Types].xml": listing("", main),
        });
        assert.equal((await readDocument(whole)).text, "X", main);
      }
      for (const [skipped] of roles) {
        const file = await wordWith(folder, HEADING, {
          ...parts,
          "[Content_Types].xml": listing(skipped),
        });
        await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE), skipped);
      }
    }));
});
