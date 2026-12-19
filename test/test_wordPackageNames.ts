import assert from "node:assert/strict";
import { describe, it } from "node:test";
import JSZip from "jszip";
import { packageNamesPlain, storedEntryCount } from "../src/core/wordPackageNames.js";
import { plainRelationships } from "../src/core/wordRelationships.js";
import { readWordTree } from "../src/node/wordParts.js";

const zipOf = async (names: string[], comment = ""): Promise<Uint8Array> => {
  const zip = new JSZip();
  names.forEach((name) => zip.file(name, "x"));
  return zip.generateAsync({ type: "uint8array", comment });
};

describe("storedEntryCount", () => {
  it("reads the count a ZIP reader reads, whatever comment follows", async () => {
    // JSZip stores the folder "b/" as an entry of its own.
    assert.equal(storedEntryCount(await zipOf(["a.xml", "b/c.xml"])), 3);
    assert.equal(storedEntryCount(await zipOf(["a.xml"], "note")), 1);
    assert.equal(storedEntryCount(await zipOf([])), 0);
  });
  it("leaves a count kept in the ZIP64 record unread", () => {
    const record = new Uint8Array(22);
    record.set([0x50, 0x4b, 0x05, 0x06], 0);
    record.set([0xff, 0xff], 10);
    assert.equal(storedEntryCount(record), undefined);
    record.set([0x02, 0x00], 10);
    assert.equal(storedEntryCount(record), 2);
  });
  it("finds nothing in bytes with no end record", () => {
    assert.equal(storedEntryCount(new Uint8Array()), undefined);
    assert.equal(storedEntryCount(new Uint8Array(40)), undefined);
  });
});

const entry = (name: string, originalName: string | undefined = name) => ({ name, originalName });

describe("packageNamesPlain", () => {
  it("passes names kept as stored, once, whole and in one case", () => {
    const entries = [entry("word/document.xml"), entry("word/"), entry("a.xml", undefined)];
    assert.equal(packageNamesPlain(entries, 3), true);
  });
  it("refuses a rewritten name, a piece, a case twin, or a count that differs", () => {
    const cases = [
      packageNamesPlain([entry("word/s.xml", "word/./s.xml")], 1),
      packageNamesPlain([entry("word/s.xml/[0].piece")], 1),
      packageNamesPlain([entry("word/s.xml/[1].LAST.PIECE")], 1),
      packageNamesPlain([entry("word/s.xml"), entry("word/S.xml")], 2),
      packageNamesPlain([entry("word/s.xml")], 2),
      packageNamesPlain([entry("word/s.xml")], undefined),
    ];
    assert.deepEqual(
      cases,
      cases.map(() => false),
    );
  });
});

const PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships";
const relations = (inside: string, rootAttributes = ""): string =>
  `<Relationships xmlns="${PACKAGE}"${rootAttributes}>${inside}</Relationships>`;
const LINK = '<Relationship Id="r1" Type="t" Target="s.xml" TargetMode="Internal"/>';
const readLinks = async (xml: string) => plainRelationships(await readWordTree(xml));

describe("plainRelationships", () => {
  it("reads links written plainly, blank text and declarations allowed", async () => {
    assert.deepEqual(await readLinks(relations(`\n ${LINK}\n`, ' xmlns:x="urn:x"')), [
      { type: "t", mode: "Internal", target: "s.xml" },
    ]);
    assert.deepEqual(await readLinks(relations("")), []);
    assert.deepEqual(await readLinks(relations('<Relationship Id="r"/>')), [
      { type: undefined, mode: undefined, target: undefined },
    ]);
  });
  it("finds nothing certain in any other form", async () => {
    const compatibility = "http://schemas.openxmlformats.org/markup-compatibility/2006";
    const forms = [
      relations(LINK, ` xmlns:mc="${compatibility}" mc:Ignorable="x"`),
      relations(`<x:wrap xmlns:x="urn:x">${LINK}</x:wrap>`),
      relations(
        `<mc:AlternateContent xmlns:mc="${compatibility}"><mc:Fallback>${LINK}</mc:Fallback></mc:AlternateContent>`,
      ),
      relations('<Relationship Id="r" Type="t" Target="s.xml" Extra="1"/>'),
      relations('<Relationship xmlns:x="urn:x" Id="r" x:Target="s.xml"/>'),
      relations('<Relationship Id="r">text</Relationship>'),
      relations("text"),
      `<Relationships xmlns="urn:other">${LINK}</Relationships>`,
      `<Other xmlns="${PACKAGE}"/>`,
    ];
    const read = await Promise.all(forms.map(readLinks));
    assert.deepEqual(
      read,
      forms.map(() => undefined),
    );
  });
});
