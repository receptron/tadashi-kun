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
  centralSignature?: number;
  diskStart?: number;
  localExtraLength?: number;
  comment?: string;
};
// How the end record is written; each field left out is the plain one-disk value.
type RawEnd = {
  count?: number;
  onDisk?: number;
  disk?: number;
  directoryDisk?: number;
  sizeDelta?: number;
  prefix?: number[];
  trailing?: number[];
};

const UNICODE_PATH = [0x75, 0x70, 0x01, 0x00, 0x01];
const BENIGN_EXTRA = [0x55, 0x54, 0x01, 0x00, 0x00];
const uint16 = (value: number): number[] => [value & 0xff, (value >> 8) & 0xff];
const uint32 = (value: number): number[] => [...uint16(value & 0xffff), ...uint16(value >>> 16)];
const ascii = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));

const localHeader = (entry: RawEntry): number[] => {
  const name = ascii(entry.local ?? entry.central);
  const extra = entry.localExtra ?? [];
  return [
    ...uint32(entry.localSignature ?? 0x04034b50),
    ...Array<number>(22).fill(0),
    ...uint16(name.length),
    ...uint16(entry.localExtraLength ?? extra.length),
    ...name,
    ...extra,
  ];
};

const centralHeader = (entry: RawEntry, offset: number): number[] => {
  const name = ascii(entry.central);
  const extra = entry.centralExtra ?? [];
  const comment = ascii(entry.comment ?? "");
  return [
    ...uint32(entry.centralSignature ?? 0x02014b50),
    ...Array<number>(24).fill(0),
    ...uint16(name.length),
    ...uint16(extra.length),
    ...uint16(comment.length),
    ...uint16(entry.diskStart ?? 0),
    ...Array<number>(6).fill(0),
    ...uint32(offset),
    ...name,
    ...extra,
    ...comment,
  ];
};

// A stored ZIP with empty entries, its names, extra fields and end record written as given.
const rawZip = (entries: RawEntry[], end: RawEnd = {}): Uint8Array => {
  const locals: number[] = [];
  const centrals: number[] = [];
  entries.forEach((entry) => {
    centrals.push(...centralHeader(entry, locals.length));
    locals.push(...localHeader(entry));
  });
  const count = end.count ?? entries.length;
  const record = [
    ...uint32(0x06054b50),
    ...uint16(end.disk ?? 0),
    ...uint16(end.directoryDisk ?? 0),
    ...uint16(end.onDisk ?? count),
    ...uint16(count),
    ...uint32(centrals.length + (end.sizeDelta ?? 0)),
    ...uint32(locals.length),
    0,
    0,
  ];
  return new Uint8Array([
    ...(end.prefix ?? []),
    ...locals,
    ...centrals,
    ...record,
    ...(end.trailing ?? []),
  ]);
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
});

describe("zipNames on the directory's layout", () => {
  it("finds a Unicode copy after another extra field, and reads past an entry's comment", () => {
    const names = zipNames(
      rawZip([
        { central: "a.xml", centralExtra: [...BENIGN_EXTRA, ...UNICODE_PATH], comment: "note" },
        { central: "b.xml", localExtra: [...BENIGN_EXTRA, ...UNICODE_PATH] },
        { central: "c.xml", centralExtra: BENIGN_EXTRA, localExtra: BENIGN_EXTRA, comment: "x" },
      ]),
    );
    assert.deepEqual(names, [
      named("a.xml", { unicodeCopy: true }),
      named("b.xml", { unicodeCopy: true }),
      named("c.xml"),
    ]);
  });
  it("walks no directory but the plain one-disk form that ends where the end record starts", () => {
    const entries: RawEntry[] = [{ central: "a.xml" }, { central: "b.xml" }];
    const forms = [
      rawZip([...entries, { central: "b.xml" }], { count: 2 }),
      rawZip(entries, { onDisk: 1 }),
      rawZip(entries, { disk: 1 }),
      rawZip(entries, { directoryDisk: 1 }),
      rawZip([{ central: "a.xml" }, { central: "b.xml", centralSignature: 0x02014b51 }]),
      rawZip([{ central: "a.xml" }, { central: "b.xml", diskStart: 1 }]),
      rawZip(entries, { sizeDelta: -1 }),
      rawZip(entries, { sizeDelta: 0xffffffff - 2 * 51 }),
      rawZip(entries, { prefix: [0] }),
      rawZip(entries, { trailing: [0] }),
      rawZip([{ central: "a.xml", centralExtra: [0x55, 0x54, 0x09, 0x00] }]),
      rawZip([{ central: "a.xml", localExtra: [0x55] }]),
    ];
    assert.deepEqual(
      forms.map(zipNames).map((names) => names?.map((name) => name.unicodeCopy)),
      // An extra field cut short counts as a Unicode copy, so the name is refused.
      [...Array<undefined>(10).fill(undefined), [true], [true]],
    );
  });
});

describe("zipNames on an unreadable directory", () => {
  it("reads no entry header that runs into the directory", () => {
    // The directory's first bytes read as one whole extra field this long.
    const intoDirectory = rawZip([{ central: "a.xml", localExtraLength: 517 }]);
    assert.deepEqual(zipNames(intoDirectory), [
      named("a.xml", { local: undefined, unicodeCopy: true }),
    ]);
  });
  it("walks no directory whose count sends a reader to a ZIP64 record", () => {
    const entries = Array.from({ length: 0xffff }, (): RawEntry => ({ central: "a" }));
    assert.equal(zipNames(rawZip(entries)), undefined);
    assert.equal(zipNames(rawZip(entries.slice(1)))?.length, 0xfffe);
  });
  it("walks nothing it cannot read plainly", () => {
    const zip64 = rawZip([{ central: "a.xml" }], { count: 0xffff });
    const short = rawZip([{ central: "a.xml" }], { count: 2 });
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
    assert.equal(
      (await readLinks(relations(`${LINK}<Relationship Id="r2" Type="u" Target="t.xml"/>`)))
        ?.length,
      2,
    );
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
      relations('<Relationship Id="r" Type="t " Target="s.xml"/>'),
      relations('<Relationship Type="t" Target="s.xml"/>'),
      relations('<Relationship Id="" Type="t" Target="s.xml"/>'),
      relations('<Relationship Id="1r" Type="t" Target="s.xml"/>'),
      relations(`${LINK}<Relationship Id="r1" Type="u" Target="t.xml"/>`),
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
