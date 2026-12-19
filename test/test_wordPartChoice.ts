import assert from "node:assert/strict";
import { describe, it } from "node:test";
import mammoth from "mammoth";
import { readFile, writeFile } from "node:fs/promises";
import JSZip from "jszip";
import {
  nameIndex,
  partChoiceUnclear,
  type PartLink,
  STRICT_TYPES,
  TRANSITIONAL_TYPES,
} from "../src/core/wordPartTargets.js";
import { readDocument } from "../src/node/readDocument.js";
import { PART_TARGET_MESSAGE } from "../src/node/wordParts.js";
import { inFolder, MAIN, MAIN_PART_TYPE, refusesWith, wordWith } from "./wordFiles.js";

const link = (
  target: string | undefined,
  joined: string,
  more: Partial<PartLink> = {},
): PartLink => ({
  type: `${TRANSITIONAL_TYPES}styles`,
  mode: undefined,
  target,
  joined,
  ...more,
});
const NAMES = ["word/document.xml", "word/s.xml"];
const choice = (links: PartLink[], names = NAMES) => ({
  kind: "styles",
  links,
  fallback: "word/styles.xml",
  names: nameIndex(names),
});

const UNCLEAR: [string, PartLink[], string[]][] = [
  ["a dot segment", [link("./s.xml", "word/./s.xml")], NAMES],
  ["a parent segment", [link("../word/s.xml", "word/../word/s.xml")], NAMES],
  ["an escape", [link("s%2Exml", "word/s%2Exml")], NAMES],
  ["a space", [link("s .xml", "word/s .xml")], [...NAMES, "word/s .xml"]],
  ["another case", [link("S.xml", "word/S.xml")], NAMES],
  ["a strict type", [link("s.xml", "word/s.xml", { type: `${STRICT_TYPES}styles` })], NAMES],
  ["an outside target", [link("s.xml", "word/s.xml", { mode: "External" })], NAMES],
  ["no target", [link(undefined, "word")], NAMES],
  ["an empty segment", [link("a//s.xml", "word/a//s.xml")], NAMES],
  ["a trailing dot", [link("s.", "word/s.")], [...NAMES, "word/s."]],
  ["no link, the usual place present", [], [...NAMES, "word/styles.xml"]],
  [
    "a link to nothing, the usual place present",
    [link("x.xml", "word/x.xml")],
    [...NAMES, "word/styles.xml"],
  ],
  ["no link, the usual place in another case", [], [...NAMES, "word/Styles.xml"]],
  // A plain link to an existing part does not excuse another link beside it, in either order.
  ...[link("./t.xml", "word/./t.xml"), link("T.xml", "word/T.xml")].flatMap(
    (other): [string, PartLink[], string[]][] => [
      [
        "a plain link before " + String(other.target),
        [link("s.xml", "word/s.xml"), other],
        [...NAMES, "word/t.xml"],
      ],
      [
        "a plain link after " + String(other.target),
        [other, link("s.xml", "word/s.xml")],
        [...NAMES, "word/t.xml"],
      ],
    ],
  ),
];
const CLEAR: [string, PartLink[], string[]][] = [
  ["a plain name", [link("s.xml", "word/s.xml")], NAMES],
  ["a path from the root", [link("/word/s.xml", "word/s.xml")], NAMES],
  [
    "an inner folder",
    [link("sub/s-1_a.xml", "word/sub/s-1_a.xml")],
    [...NAMES, "word/sub/s-1_a.xml"],
  ],
  ["an inside target said so", [link("s.xml", "word/s.xml", { mode: "Internal" })], NAMES],
  ["no link and no usual place", [], NAMES],
  ["a link to nothing and no usual place", [link("x.xml", "word/x.xml")], NAMES],
  ["another kind's link", [link("../x", "word/../x", { type: `${STRICT_TYPES}numbering` })], NAMES],
];

describe("partChoiceUnclear", () => {
  it("finds a link Word may resolve apart from mammoth, or a part only mammoth opens", () => {
    assert.deepEqual(
      UNCLEAR.map(([name, links, names]) => [name, partChoiceUnclear(choice(links, names))]),
      UNCLEAR.map(([name]) => [name, true]),
    );
  });
  it("passes plain internal links and a usual place that is absent", () => {
    assert.deepEqual(
      CLEAR.map(([name, links, names]) => [name, partChoiceUnclear(choice(links, names))]),
      CLEAR.map(([name]) => [name, false]),
    );
  });
});

const STYLES = `<w:styles xmlns:w="${MAIN}"><w:style w:type="paragraph" w:styleId="H"><w:name w:val="heading 1"/></w:style></w:styles>`;
const HEADING = '<w:p><w:pPr><w:pStyle w:val="H"/></w:pPr><w:r><w:t>X</w:t></w:r></w:p>';
const relationships = (type: string, target: string): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="${type}styles" Target="${target}"/></Relationships>`;
const styledAt = (folder: string, type: string, target: string): Promise<string> =>
  wordWith(folder, HEADING, {
    "word/_rels/document.xml.rels": relationships(type, target),
    "word/s.xml": STYLES,
  });

// Written out apart from the reader's constant, so a typo there cannot move both.
const STRICT_RELATIONSHIPS = "http://purl.oclc.org/ooxml/officeDocument/relationships/";
const UNFOLLOWED: [string, string][] = [
  [TRANSITIONAL_TYPES, "./s.xml"],
  [TRANSITIONAL_TYPES, "../word/s.xml"],
  [TRANSITIONAL_TYPES, "S.xml"],
  [STRICT_RELATIONSHIPS, "s.xml"],
];

describe("readDocument on where the styles part is named", () => {
  it("refuses links mammoth does not follow to the part Word reads", () =>
    inFolder(async (folder) => {
      for (const [type, target] of UNFOLLOWED) {
        const file = await styledAt(folder, type, target);
        assert.equal((await mammoth.convertToHtml({ path: file })).value, "<p>X</p>");
        await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE));
      }
    }));
  it("reads a plain link, written from the folder or the root", () =>
    inFolder(async (folder) => {
      for (const target of ["s.xml", "/word/s.xml"]) {
        const file = await styledAt(folder, TRANSITIONAL_TYPES, target);
        assert.equal((await mammoth.convertToHtml({ path: file })).value, "<h1>X</h1>");
        assert.equal((await readDocument(file)).text, "X");
      }
    }));
  it("refuses a styles part at its usual place that nothing links", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, HEADING, {
        "word/_rels/document.xml.rels": relationships(TRANSITIONAL_TYPES, "x.xml"),
        "word/styles.xml": STYLES,
        // Typed as styles, so only the part nothing links is left to refuse it.
        "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${MAIN_PART_TYPE}<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
      });
      assert.equal((await mammoth.convertToHtml({ path: file })).value, "<h1>X</h1>");
      await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE));
    }));
});

const DOCUMENT_RELATIONSHIPS = "word/_rels/document.xml.rels";
const rezipped = async (file: string, edit: (zip: JSZip) => void): Promise<string> => {
  const zip = await JSZip.loadAsync(await readFile(file));
  edit(zip);
  await writeFile(file, await zip.generateAsync({ type: "uint8array" }));
  return file;
};
const htmlOf = async (file: string): Promise<string> =>
  (await mammoth.convertToHtml({ path: file })).value;
const OPEN_RELATIONSHIPS =
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"';
const linked = (kind: string, target: string, mode = ""): string =>
  `${OPEN_RELATIONSHIPS}><Relationship Id="rId9" Type="${TRANSITIONAL_TYPES}${kind}" Target="${target}"${mode}/></Relationships>`;
const ROOTS: Record<string, string> = {
  numbering: "numbering",
  comments: "comments",
  footnotes: "footnotes",
  endnotes: "endnotes",
};

describe("readDocument on how a link and the relationship file are written", () => {
  it("refuses a link outside the package and reads one said to be inside", () =>
    inFolder(async (folder) => {
      const at = (mode: string) =>
        wordWith(folder, HEADING, {
          [DOCUMENT_RELATIONSHIPS]: linked("styles", "s.xml", mode),
          "word/s.xml": STYLES,
        });
      await assert.rejects(
        readDocument(await at(' TargetMode="External"')),
        refusesWith(PART_TARGET_MESSAGE),
      );
      assert.equal((await readDocument(await at(' TargetMode="Internal"'))).text, "X");
    }));
  it("refuses an unusual target for the body and for every other kind", () =>
    inFolder(async (folder) => {
      const body = await wordWith(folder, HEADING, {
        "_rels/.rels": linked("officeDocument", "word/./document.xml"),
      });
      await assert.rejects(readDocument(body), refusesWith(PART_TARGET_MESSAGE));
      // No link to the body: mammoth reads its usual place, which Word does not open.
      const unlinked = await wordWith(folder, HEADING, {
        "_rels/.rels": `${OPEN_RELATIONSHIPS}/>`,
      });
      assert.equal(await htmlOf(unlinked), "<p>X</p>");
      await assert.rejects(readDocument(unlinked), refusesWith(PART_TARGET_MESSAGE));
      for (const [kind, root] of Object.entries(ROOTS)) {
        const file = await wordWith(folder, HEADING, {
          [DOCUMENT_RELATIONSHIPS]: linked(kind, "./x.xml"),
          "word/x.xml": `<w:${root} xmlns:w="${MAIN}"/>`,
        });
        await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE), kind);
      }
    }));
  it("refuses a relationship file named in another case, or wrapped in compatibility markup", () =>
    inFolder(async (folder) => {
      const renamed = await rezipped(await styledAt(folder, TRANSITIONAL_TYPES, "s.xml"), (zip) => {
        const written = zip.file(DOCUMENT_RELATIONSHIPS);
        zip.remove(DOCUMENT_RELATIONSHIPS);
        if (written !== null) zip.file("word/_rels/Document.xml.rels", written.async("string"));
      });
      const compatibility = "http://schemas.openxmlformats.org/markup-compatibility/2006";
      const wrapped = await wordWith(folder, HEADING, {
        [DOCUMENT_RELATIONSHIPS]: `${OPEN_RELATIONSHIPS} xmlns:mc="${compatibility}" xmlns:e="urn:example:e" mc:Ignorable="e" mc:ProcessContent="e:wrap"><e:wrap><Relationship Id="rId9" Type="${TRANSITIONAL_TYPES}styles" Target="s.xml"/></e:wrap></Relationships>`,
        "word/s.xml": STYLES,
      });
      for (const file of [renamed, wrapped]) {
        assert.equal(await htmlOf(file), "<p>X</p>");
        await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE));
      }
    }));
});

describe("readDocument on part names as the ZIP stores them", () => {
  it("refuses part names a ZIP reader rewrites, stores twice or splits into pieces", () =>
    inFolder(async (folder) => {
      const plain = () => styledAt(folder, TRANSITIONAL_TYPES, "s.xml");
      const rewritten = await rezipped(await plain(), (zip) => {
        zip.remove("word/s.xml");
        zip.file("word/./s.xml", STYLES);
      });
      assert.equal(await htmlOf(rewritten), "<h1>X</h1>");
      // The name read last is unchanged, so only the stored names show the second copy.
      const twice = await rezipped(await plain(), (zip) => {
        zip.remove("word/s.xml");
        zip.file("word/./s.xml", STYLES);
        zip.file("word/s.xml", STYLES);
      });
      const apart = await plain();
      const bytes = await readFile(apart);
      const local = bytes.indexOf("word/s.xml");
      bytes.write("word/t.xml", local);
      await writeFile(apart, bytes);
      const pieces = await rezipped(await plain(), (zip) => {
        zip.remove("word/s.xml");
        zip.file("word/s.xml/[0].piece", STYLES.slice(0, 20));
        zip.file("word/s.xml/[1].last.piece", STYLES.slice(20));
      });
      for (const file of [rewritten, twice, apart, pieces])
        await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE));
      assert.equal((await readDocument(await plain())).text, "X");
    }));
});
