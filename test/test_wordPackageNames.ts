import assert from "node:assert/strict";
import { describe, it } from "node:test";
import JSZip from "jszip";
import { packageNamesPlain, type ZipName, zipNames } from "../src/core/wordPackageNames.js";
import { plainRelationships } from "../src/core/wordRelationships.js";
import { readWordTree } from "../src/node/wordParts.js";

type RawEntry = {
  central: string;
  local?: string;
  centralExtra?: number[];
  localExtra?: number[];
  localSignature?: number;
};

const UNICODE_PATH = [0x75, 0x70, 0x01, 0x00, 0x01];
const uint16 = (value: number): number[] => [value & 0xff, (value >> 8) & 0xff];
const uint32 = (value: number): number[] => [...uint16(value & 0xffff), ...uint16(value >>> 16)];
const ascii = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));

// A stored ZIP with empty entries, its names and extra fields written as given.
const rawZip = (entries: RawEntry[], count = entries.length): Uint8Array => {
  const locals: number[] = [];
  const centrals: number[] = [];
  entries.forEach((entry) => {
    const offset = locals.length;
    const localName = ascii(entry.local ?? entry.central);
    const localExtra = entry.localExtra ?? [];
    locals.push(...uint32(entry.localSignature ?? 0x04034b50), ...Array<number>(22).fill(0));
    locals.push(
      ...uint16(localName.length),
      ...uint16(localExtra.length),
      ...localName,
      ...localExtra,
    );
    const centralName = ascii(entry.central);
    const centralExtra = entry.centralExtra ?? [];
    centrals.push(...uint32(0x02014b50), ...Array<number>(24).fill(0));
    centrals.push(...uint16(centralName.length), ...uint16(centralExtra.length), 0, 0);
    centrals.push(...Array<number>(8).fill(0), ...uint32(offset), ...centralName, ...centralExtra);
  });
  const end = [
    ...uint32(0x06054b50),
    0,
    0,
    0,
    0,
    ...uint16(count),
    ...uint16(count),
    ...uint32(centrals.length),
    ...uint32(locals.length),
    0,
    0,
  ];
  return new Uint8Array([...locals, ...centrals, ...end]);
};

const named = (central: string, more: Partial<ZipName> = {}): ZipName => ({
  central,
  local: central,
  unicodeCopy: false,
  ...more,
});

describe("zipNames", () => {
  it("reads each name from the directory and from the entry, as JSZip writes them", async () => {
    const zip = new JSZip();
    zip.file("a.xml", "x");
    zip.file("b/c.xml", "x");
    const bytes = await zip.generateAsync({ type: "uint8array", comment: "note" });
    assert.deepEqual(zipNames(bytes), [named("a.xml"), named("b/"), named("b/c.xml")]);
  });
  it("keeps a name that differs before the data, and a Unicode copy in either place", () => {
    const names = zipNames(
      rawZip([
        { central: "s.xml", local: "t.xml" },
        { central: "u.xml", centralExtra: UNICODE_PATH },
        { central: "v.xml", localExtra: UNICODE_PATH },
        { central: "w.xml", localSignature: 0x04034b51 },
      ]),
    );
    assert.deepEqual(names, [
      named("s.xml", { local: "t.xml" }),
      named("u.xml", { unicodeCopy: true }),
      named("v.xml", { unicodeCopy: true }),
      named("w.xml", { local: undefined, unicodeCopy: true }),
    ]);
  });
  it("walks nothing it cannot read plainly", () => {
    const zip64 = rawZip([{ central: "a.xml" }], 0xffff);
    const short = rawZip([{ central: "a.xml" }], 2);
    const cases = [
      zipNames(new Uint8Array()),
      zipNames(new Uint8Array(40)),
      zipNames(zip64),
      zipNames(short),
    ];
    assert.deepEqual(
      cases,
      cases.map(() => undefined),
    );
    assert.deepEqual(zipNames(rawZip([])), []);
  });
});

describe("packageNamesPlain", () => {
  it("passes names read back exactly as stored, plain, once, whole and in one case", () => {
    assert.equal(
      packageNamesPlain(
        ["word/", "word/document.xml", "[Content_Types].xml"],
        [named("[Content_Types].xml"), named("word/"), named("word/document.xml")],
      ),
      true,
    );
    assert.equal(packageNamesPlain([], []), true);
  });
  it("refuses any name stored, copied or read back otherwise", () => {
    const cases = [
      packageNamesPlain(["s.xml"], undefined),
      packageNamesPlain(["s.xml"], [named("s.xml", { local: "t.xml" })]),
      packageNamesPlain(["s.xml"], [named("s.xml", { local: undefined })]),
      packageNamesPlain(["s.xml"], [named("s.xml", { unicodeCopy: true })]),
      packageNamesPlain(["word/s.xml"], [named("word/./s.xml")]),
      packageNamesPlain(["word/s.xml"], [named("word/s.xml"), named("word/s.xml")]),
      packageNamesPlain(["word/s.xml", "word/t.xml"], [named("word/s.xml")]),
      packageNamesPlain(["word/s.xml", "word/s.xml"], [named("word/s.xml"), named("word/t.xml")]),
      packageNamesPlain(["a b.xml"], [named("a b.xml")]),
      packageNamesPlain(["\u00e9.xml"], [named("\u00e9.xml")]),
      packageNamesPlain(["s.xml/[0].piece"], [named("s.xml/[0].piece")]),
      packageNamesPlain(["s.xml/[1].LAST.PIECE"], [named("s.xml/[1].LAST.PIECE")]),
      packageNamesPlain(["s.xml", "S.xml"], [named("s.xml"), named("S.xml")]),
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
