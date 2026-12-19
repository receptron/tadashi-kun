import assert from "node:assert/strict";
import { describe, it } from "node:test";
import JSZip from "jszip";
import { shortDigest } from "../src/core/sourceChange.js";
import { readDocument } from "../src/node/readDocument.js";
import { PART_TARGET_MESSAGE } from "../src/node/wordParts.js";
import { inFolder, MAIN_PART_TYPE, refusesWith, wordWith } from "./wordFiles.js";

const MARK = '<w:pPr><w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr>';
const deleted = (inside = ""): string => `<w:p>${MARK}${inside}</w:p>`;

const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const linked = (mark: string): string =>
  `<w:p xmlns:r="${RELATIONSHIPS}"><w:hyperlink r:id="rId9"><w:r><w:t>規程</w:t></w:r></w:hyperlink></w:p>${mark}`;
const targets = (target: string): Record<string, string> => ({
  "word/_rels/document.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="${RELATIONSHIPS}/hyperlink" Target="${target}" TargetMode="External"/></Relationships>`,
});
const types = (bin: string): Record<string, string> => ({
  "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="${bin}"/>${MAIN_PART_TYPE}</Types>`,
});
const packaged = (extra: string): Record<string, string> => ({
  ...targets("https://a.example/"),
  "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONSHIPS}/officeDocument" Target="word/document.xml"/>${extra}</Relationships>`,
});
const LINK = targets("https://a.example/");

const pairs = [
  ["https://a.example/", "https://b.example/"].map(targets),
  [
    "",
    `<Relationship Id="rId2" Type="${RELATIONSHIPS}/extended-properties" Target="docProps/app.xml"/>`,
  ].map(packaged),
  ["image/png", "image/jpeg"].map((bin) => ({ ...targets("https://a.example/"), ...types(bin) })),
  ["h1", "h2"].map((tag) => ({ ...LINK, "mammoth/style-map": `p => ${tag}:fresh` })),
  ...["footnotes", "endnotes", "comments"].map((story) =>
    ["https://a.example/", "https://b.example/"].map((target) => ({
      ...LINK,
      [`word/_rels/${story}.xml.rels`]: targets(target)["word/_rels/document.xml.rels"] ?? "",
    })),
  ),
  // Bytes that read alike as UTF-8, and bytes that differ only in the high bit.
  [[0xff], [0xfe]].map((bytes) => ({ ...LINK, "word/media/pic.bin": Uint8Array.from(bytes) })),
  [
    [0x41, 0x7f],
    [0x41, 0xff],
  ].map((bytes) => ({ ...LINK, "word/media/pic.bin": Uint8Array.from(bytes) })),
  ["b", "c"].map((name) => ({
    ...LINK,
    "word/media/a.bin": "A",
    [`word/media/${name}.bin`]: "B",
  })),
];

describe("readDocument layout records every file in the package of such a file", () => {
  it("changes with them only when such a paragraph is left", () =>
    inFolder(async (folder) => {
      await Promise.all(
        pairs.flatMap((parts) =>
          [deleted(), ""].map(async (mark) => {
            const readings = await Promise.all(
              parts.map(async (part) => readDocument(await wordWith(folder, linked(mark), part))),
            );
            assert.equal(readings[0]?.text, readings[1]?.text);
            assert.equal(readings[0]?.layout === readings[1]?.layout, mark === "");
          }),
        ),
      );
    }));

  // A name holding a line break could read as two files in the record; it is refused before that.
  it("refuses a file name holding a line break", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, linked(deleted()), {
        ...LINK,
        [`x/a:${shortDigest("A")}\nx/b`]: "Z",
      });
      await assert.rejects(readDocument(file), refusesWith(PART_TARGET_MESSAGE));
    }));

  it("does not depend on the order of the files in the package, and lists them by name", () =>
    inFolder(async (folder) => {
      const orders = [
        { ...LINK, "word/media/a.bin": "A", "word/media/b.bin": "B" },
        { ...LINK, "word/media/b.bin": "B", "word/media/a.bin": "A" },
      ];
      const readings = await Promise.all(
        orders.map(async (parts) => readDocument(await wordWith(folder, linked(deleted()), parts))),
      );
      assert.equal(readings[0]?.layout, readings[1]?.layout);
      const lines = (readings[0]?.layout ?? "").split("\n");
      const media = lines.filter((line) => line.startsWith('["word/media/'));
      assert.deepEqual(
        media.map((line) => line.split('"')[1]),
        ["word/media/a.bin", "word/media/b.bin"],
      );
    }));
});

describe("readDocument reads the package again only for such a file", () => {
  const PROBE = "word/media/probe.bin";
  const isZipEntry = (value: unknown): value is JSZip.JSZipObject =>
    typeof value === "object" && value !== null && "nodeStream" in value;

  // Counts reads of the probe file; the first read of every file is the size check.
  const probeReads = async (read: () => Promise<unknown>): Promise<number> => {
    const zip = new JSZip();
    zip.file(PROBE, "x");
    const entry = zip.file(PROBE);
    if (entry === null) throw new Error("probe missing");
    const prototype: unknown = Object.getPrototypeOf(entry);
    if (!isZipEntry(prototype)) throw new Error("no shared entry prototype");
    const original = prototype.nodeStream;
    const count = { reads: 0 };
    prototype.nodeStream = function (this: JSZip.JSZipObject, ...rest) {
      if (this.name === PROBE) count.reads += 1;
      return original.apply(this, rest);
    };
    try {
      await read();
    } finally {
      prototype.nodeStream = original;
    }
    return count.reads;
  };

  it("reads each file once more when a deleted-mark paragraph is left, and not otherwise", () =>
    inFolder(async (folder) => {
      const bodies = [linked(""), linked(deleted()), `${deleted()}${linked("")}`];
      const files = await Promise.all(
        bodies.map((body) => wordWith(folder, body, { ...LINK, [PROBE]: "x" })),
      );
      const reads = await files.reduce<Promise<number[]>>(async (found, file) => {
        const earlier = await found;
        earlier.push(await probeReads(() => readDocument(file)));
        return earlier;
      }, Promise.resolve([]));
      assert.deepEqual(reads, [1, 2, 1]);
    }));
});
