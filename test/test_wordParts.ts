import { DocumentProblem } from "../src/core/documentProblem.js";
import assert from "node:assert/strict";
import { CHECKBOX_VALUE_MESSAGE } from "../src/core/wordMessages.js";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import JSZip from "jszip";
import { HIDDEN_STYLE_MESSAGE, HIDDEN_TEXT_MESSAGE } from "../src/core/wordHidden.js";
import { readDocumentText } from "../src/node/readDocument.js";
import {
  MAX_PART_BYTES,
  MAX_PART_MEBIBYTES,
  MAX_PARTS,
  relationshipsPath,
  PART_TOO_LARGE_MESSAGE,
  readWordPart,
  readWordTree,
  refuseHeavyParts,
  TOO_MANY_NODES_MESSAGE,
  TOO_MANY_PARTS_MESSAGE,
} from "../src/node/wordParts.js";
import { MAX_PART_NODES } from "../src/core/xmlNodes.js";
import { inFolder, MAIN, paragraphWith, refusesWith, wordWith } from "./wordFiles.js";

// Word reads "off" as unticked and mammoth as ticked, so this box always stops the read.
const OFF_BOX =
  '<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="off"/></w14:checkbox></w:sdtPr>' +
  "<w:sdtContent><w:r><w:t>☐</w:t></w:r></w:sdtContent></w:sdt>";
const HIDDEN_RUN = "<w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>秘</w:t></w:r></w:p>";
const MOVED_BODY = "word/sub/body.xml";

describe("readDocumentText on the Word parts mammoth reads", () => {
  it("checks the body where the package relationships put it", () =>
    inFolder(async (folder) => {
      const moved = (body: string): Promise<string> => wordWith(folder, body, {}, MOVED_BODY);
      assert.equal(await readDocumentText(await moved(paragraphWith(""))), "出張を許可する");
      const hidden = await moved(paragraphWith("") + HIDDEN_RUN);
      await assert.rejects(readDocumentText(hidden), refusesWith(HIDDEN_TEXT_MESSAGE));
      const checkbox = await moved(paragraphWith(OFF_BOX));
      await assert.rejects(readDocumentText(checkbox), refusesWith(CHECKBOX_VALUE_MESSAGE));
    }));

  it("refuses hidden text in a footnote", () =>
    inFolder(async (folder) => {
      const footnotes = `<w:footnotes xmlns:w="${MAIN}">${HIDDEN_RUN}</w:footnotes>`;
      const file = await wordWith(folder, paragraphWith(""), { "word/footnotes.xml": footnotes });
      await assert.rejects(readDocumentText(file), refusesWith(HIDDEN_TEXT_MESSAGE));
    }));

  it("refuses hidden text in endnotes and comments, each on its own", () =>
    inFolder(async (folder) => {
      const endnotes = `<w:endnotes xmlns:w="${MAIN}">${HIDDEN_RUN}</w:endnotes>`;
      const comments = `<w:comments xmlns:w="${MAIN}">${HIDDEN_RUN}</w:comments>`;
      const files = await Promise.all([
        wordWith(folder, paragraphWith(""), { "word/endnotes.xml": endnotes }),
        wordWith(folder, paragraphWith(""), { "word/comments.xml": comments }),
      ]);
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(HIDDEN_TEXT_MESSAGE)),
        ),
      );
    }));

  it("checks the styles where the document relationships put them", () =>
    inFolder(async (folder) => {
      const styles = `<w:styles xmlns:w="${MAIN}"><w:style w:styleId="s"><w:rPr><w:vanish/></w:rPr></w:style></w:styles>`;
      const relationships = [
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
        '<Relationship Id="rS" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="sub/styles.xml"/>',
        "</Relationships>",
      ].join("");
      const file = await wordWith(folder, paragraphWith(""), {
        "word/sub/styles.xml": styles,
        "word/_rels/document.xml.rels": relationships,
      });
      await assert.rejects(readDocumentText(file), refusesWith(HIDDEN_STYLE_MESSAGE));
    }));
});

describe("readWordPart and refuseHeavyParts limits", () => {
  it(
    "refuses a part as soon as it passes the limit, without waiting for its end",
    { timeout: 5000 },
    async () => {
      const neverEnding = new Readable({ read: () => undefined });
      neverEnding.push(Buffer.from("x".repeat(100)));
      const zip = new JSZip();
      zip.file("part.xml", neverEnding);
      const entry = zip.file("part.xml");
      assert.ok(entry !== null);
      await assert.rejects(readWordPart(entry, 10), refusesWith(PART_TOO_LARGE_MESSAGE));
    },
  );

  it("refuses a file with more parts than the limit, however small they are", async () => {
    const zip = new JSZip();
    zip.folder("word");
    ["a", "b", "c"].forEach((name) => zip.file(`word/${name}.bin`, ""));
    await refuseHeavyParts(zip, MAX_PART_BYTES, 3);
    await assert.rejects(
      refuseHeavyParts(zip, MAX_PART_BYTES, 2),
      refusesWith(TOO_MANY_PARTS_MESSAGE),
    );
    assert.equal(MAX_PARTS, 5000);
  });

  it("refuses a part past the default size, both when read and when checked", async () => {
    const MEBIBYTE = Buffer.alloc(1024 * 1024);
    const oneMoreThanLimit = MAX_PART_MEBIBYTES + 1;
    const zipOfLargePart = (): JSZip => {
      let pushed = 0;
      const zip = new JSZip();
      const stream = new Readable({
        read() {
          pushed += 1;
          this.push(pushed > oneMoreThanLimit ? null : MEBIBYTE);
        },
      });
      zip.file("large.bin", stream);
      return zip;
    };
    const entry = zipOfLargePart().file("large.bin");
    assert.ok(entry !== null);
    await assert.rejects(readWordPart(entry), refusesWith(PART_TOO_LARGE_MESSAGE));
    await assert.rejects(refuseHeavyParts(zipOfLargePart()), refusesWith(PART_TOO_LARGE_MESSAGE));
  });

  it("counts the parts by default, before opening any of them", async () => {
    const zip = new JSZip();
    Array.from({ length: MAX_PARTS + 1 }, (_, index) => zip.file(`p${index}.bin`, ""));
    const opened: string[] = [];
    Object.values(zip.files).forEach((entry) => {
      entry.nodeStream = () => {
        opened.push(entry.name);
        throw new Error("opened");
      };
    });
    await assert.rejects(refuseHeavyParts(zip), refusesWith(TOO_MANY_PARTS_MESSAGE));
    assert.deepEqual(opened, []);
  });
});

describe("readWordPart", () => {
  it("reads a part up to the limit and refuses one past it", async () => {
    const zip = new JSZip();
    zip.file("part.xml", "あいう");
    const entry = zip.file("part.xml");
    assert.ok(entry !== null);
    const size = Buffer.byteLength("あいう");
    assert.equal(await readWordPart(entry, size), "あいう");
    await assert.rejects(readWordPart(entry, size - 1), refusesWith(PART_TOO_LARGE_MESSAGE));
  });

  it("checks every part's unpacked size, not only the ones read for text", async () => {
    const zip = new JSZip();
    zip.file("word/_rels/document.xml.rels", "x".repeat(10));
    zip.file("word/document.xml", "y");
    await refuseHeavyParts(zip, 10);
    await assert.rejects(refuseHeavyParts(zip, 9), refusesWith(PART_TOO_LARGE_MESSAGE));
  });

  it("counts a part's size across every piece it unpacks in, under a fixed default", async () => {
    const text = "あ".repeat(6000);
    const packed = new JSZip();
    packed.file("word/document.xml", text);
    const bytes = await packed.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    const zip = await JSZip.loadAsync(bytes);
    const entry = zip.file("word/document.xml");
    assert.ok(entry !== null);
    const size = Buffer.byteLength(text);
    assert.equal(await readWordPart(entry, size), text);
    await assert.rejects(readWordPart(entry, size - 1), refusesWith(PART_TOO_LARGE_MESSAGE));
    await refuseHeavyParts(zip, size);
    await assert.rejects(refuseHeavyParts(zip, size - 1), refusesWith(PART_TOO_LARGE_MESSAGE));
    assert.equal(MAX_PART_MEBIBYTES, 64);
    assert.equal(MAX_PART_BYTES, 67_108_864);
  });

  it("rejects a part mammoth's reader cannot parse, which it hands back instead of throwing", async () => {
    await assert.rejects(readWordTree("<a><b></a>"));
    await assert.rejects(readWordTree("<parsererror>bad</parsererror>"));
    assert.notEqual(await readWordTree(`<w:p xmlns:w="${MAIN}"/>`), undefined);
  });
});

describe("an oversized Word part", () => {
  // An explained problem, so reading the Word file adds no general advice after it.
  it("is refused as a problem the reader explains", async () => {
    const zip = new JSZip();
    zip.file("part.xml", "abc");
    const entry = zip.file("part.xml");
    assert.ok(entry !== null);
    await assert.rejects(
      readWordPart(entry, 2),
      (error: unknown) =>
        error instanceof DocumentProblem && error.message === PART_TOO_LARGE_MESSAGE,
    );
  });
});

// A BMP filled with grey #3c3c3c is a run of "<" bytes, none of them markup.
const greyBitmap = (): Buffer =>
  Buffer.concat([Buffer.from("BM"), Buffer.alloc(MAX_PART_NODES + 1, 0x3c)]);

// One root holding `count - 1` empty elements, under a name only a relationship would point at.
const zipWithNodes = (count: number): JSZip =>
  new JSZip().file("word/custom.wml", `<a>${"<b/>".repeat(count - 1)}</a>`);

describe("refuseHeavyParts on the number of XML nodes", () => {
  it("refuses an XML part past the limit under any name, at the default limit", async () => {
    await refuseHeavyParts(zipWithNodes(MAX_PART_NODES));
    await assert.rejects(
      refuseHeavyParts(zipWithNodes(MAX_PART_NODES + 1)),
      refusesWith(TOO_MANY_NODES_MESSAGE),
    );
  });

  it("passes on what the caller gives, attributes counted", async () => {
    const zip = new JSZip().file("word/document.xml", '<w:p a="1"/><w:p/>');
    await refuseHeavyParts(zip, MAX_PART_BYTES, MAX_PARTS, 3);
    await assert.rejects(
      refuseHeavyParts(zip, MAX_PART_BYTES, MAX_PARTS, 2),
      refusesWith(TOO_MANY_NODES_MESSAGE),
    );
  });

  it("does not count the bytes of an image as markup", async () => {
    await refuseHeavyParts(new JSZip().file("word/media/image1.bmp", greyBitmap()));
  });

  it("stops reading a Word file whose body is a long run of empty paragraphs", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, "<w:p/>".repeat(MAX_PART_NODES));
      await assert.rejects(readDocumentText(file), refusesWith(TOO_MANY_NODES_MESSAGE));
    }));
});

describe("relationshipsPath", () => {
  it("puts a part's relationships where mammoth looks for them", () => {
    const paths = ["word/document.xml", "document.xml", "a/b/notes.xml", "/word/x.xml", ""];
    assert.deepEqual(paths.map(relationshipsPath), [
      "word/_rels/document.xml.rels",
      "_rels/document.xml.rels",
      "a/b/_rels/notes.xml.rels",
      "/word/_rels/x.xml.rels",
      "_rels/.rels",
    ]);
  });
});
