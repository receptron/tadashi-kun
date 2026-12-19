import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readDocument } from "../src/node/readDocument.js";
import { inFolder, wordWith } from "./wordFiles.js";

const MARK = '<w:pPr><w:rPr><w:del w:id="1" w:author="a"/></w:rPr></w:pPr>';
const deleted = (inside = ""): string => `<w:p>${MARK}${inside}</w:p>`;

const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const linked = (mark: string): string =>
  `<w:p xmlns:r="${RELATIONSHIPS}"><w:hyperlink r:id="rId9"><w:r><w:t>規程</w:t></w:r></w:hyperlink></w:p>${mark}`;
const targets = (target: string): Record<string, string> => ({
  "word/_rels/document.xml.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="${RELATIONSHIPS}/hyperlink" Target="${target}" TargetMode="External"/></Relationships>`,
});
const types = (bin: string): Record<string, string> => ({
  "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="bin" ContentType="${bin}"/></Types>`,
});
const packaged = (extra: string): Record<string, string> => ({
  ...targets("https://a.example/"),
  "_rels/.rels": `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONSHIPS}/officeDocument" Target="word/document.xml"/>${extra}</Relationships>`,
});
const LINK = targets("https://a.example/");

describe("readDocument layout records every file in the package of such a file", () => {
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
    // Two bytes that read as the same text when taken as UTF-8.
    [[0xff], [0xfe]].map((bytes) => ({ ...LINK, "word/media/pic.bin": Uint8Array.from(bytes) })),
    ["b", "c"].map((name) => ({
      ...LINK,
      "word/media/a.bin": "A",
      [`word/media/${name}.bin`]: "B",
    })),
  ];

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
      const media = lines.filter((line) => line.startsWith("word/media/"));
      assert.deepEqual(
        media.map((line) => line.split(":")[0]),
        ["word/media/a.bin", "word/media/b.bin"],
      );
    }));
});
