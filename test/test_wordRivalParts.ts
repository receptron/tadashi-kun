import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasRivalTargets } from "../src/core/wordPartTargets.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { PART_TARGET_MESSAGE, RIVAL_PARTS_MESSAGE } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const TYPES = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
const relations = (links: [string, string][]): string =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links
    .map(
      ([type, target], index) =>
        `<Relationship Id="rId${index + 1}" Type="${TYPES}${type}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;
const said = (text: string): string => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
const OTHER_BODY = `<w:document xmlns:w="${MAIN}"><w:body>${said("別の本文")}</w:body></w:document>`;
const PART_ROOTS: Record<string, string> = {
  comments: "comments",
  endnotes: "endnotes",
  footnotes: "footnotes",
  numbering: "numbering",
  styles: "styles",
};
const emptyPart = (kind: string): string => `<w:${PART_ROOTS[kind]} xmlns:w="${MAIN}"/>`;

describe("hasRivalTargets", () => {
  const exists = (path: string): boolean => path !== "missing.xml";
  it("finds two different parts that both exist, in either order", () => {
    assert.equal(hasRivalTargets(["a.xml", "b.xml"], exists), true);
    assert.equal(hasRivalTargets(["b.xml", "a.xml"], exists), true);
    assert.equal(hasRivalTargets(["a.xml", "b.xml", "a.xml"], exists), true);
  });
  it("passes one part, one part named twice, and parts that do not exist", () => {
    const cases = [[], ["a.xml"], ["a.xml", "a.xml"], ["a.xml", "missing.xml"], ["missing.xml"]];
    assert.deepEqual(
      cases.map((targets) => hasRivalTargets(targets, exists)),
      cases.map(() => false),
    );
  });
});

describe("readDocumentText on a body named by two relationships", () => {
  const withBodies = (folder: string, targets: string[]): Promise<string> =>
    wordWith(folder, said("本文"), {
      "_rels/.rels": relations(targets.map((target) => ["officeDocument", target])),
      "word/other.xml": OTHER_BODY,
    });
  it("refuses two bodies that both exist, in either order and written from the root", () =>
    inFolder(async (folder) => {
      const orders = [
        ["word/document.xml", "word/other.xml"],
        ["word/other.xml", "word/document.xml"],
        ["/word/other.xml", "word/document.xml"],
      ];
      await Promise.all(
        orders.map(async (targets) =>
          assert.rejects(
            readDocumentText(await withBodies(folder, targets)),
            refusesWith(RIVAL_PARTS_MESSAGE),
          ),
        ),
      );
    }));
  it("reads one body named twice, written either way, or beside a missing one", () =>
    inFolder(async (folder) => {
      const shapes = [
        ["word/document.xml", "word/document.xml"],
        ["/word/document.xml", "word/document.xml"],
        ["word/missing.xml", "word/document.xml"],
      ];
      const texts = await Promise.all(
        shapes.map(async (targets) => readDocumentText(await withBodies(folder, targets))),
      );
      assert.deepEqual(texts, ["本文", "本文", "本文"]);
    }));
});

describe("readDocumentText on a part of the body named by two relationships", () => {
  const withParts = (folder: string, kind: string, targets: string[]): Promise<string> =>
    wordWith(folder, said("本文"), {
      "word/_rels/document.xml.rels": relations(targets.map((target) => [kind, target])),
      "word/first.xml": emptyPart(kind),
      "word/second.xml": emptyPart(kind),
    });
  it("refuses each kind mammoth reads only one of", () =>
    inFolder(async (folder) => {
      await Promise.all(
        Object.keys(PART_ROOTS).map(async (kind) =>
          assert.rejects(
            readDocumentText(await withParts(folder, kind, ["first.xml", "second.xml"])),
            refusesWith(RIVAL_PARTS_MESSAGE),
          ),
        ),
      );
    }));
  it("refuses rivals after a missing target that differ only in case", () =>
    inFolder(async (folder) => {
      const file = await wordWith(folder, said("本文"), {
        "word/_rels/document.xml.rels": relations(
          ["missing.xml", "First.xml", "first.xml"].map((target) => ["styles", target]),
        ),
        "word/First.xml": emptyPart("styles"),
        "word/first.xml": emptyPart("styles"),
      });
      await assert.rejects(readDocumentText(file), refusesWith(RIVAL_PARTS_MESSAGE));
    }));
  it("reads each kind named once or twice to one part, and kinds that may repeat", () =>
    inFolder(async (folder) => {
      const shapes: [string, string[]][] = [
        ...Object.keys(PART_ROOTS).flatMap((kind): [string, string[]][] => [
          [kind, ["first.xml"]],
          [kind, ["first.xml", "first.xml"]],
          [kind, ["missing.xml", "first.xml"]],
        ]),
        ["theme", ["first.xml", "second.xml"]],
      ];
      const texts = await Promise.all(
        shapes.map(async ([kind, targets]) =>
          readDocumentText(await withParts(folder, kind, targets)),
        ),
      );
      assert.deepEqual(
        texts,
        shapes.map(() => "本文"),
      );
    }));
});

describe("readDocumentText on rival parts mammoth resolves in other ways", () => {
  const typed = (type: string, target: string | null): string =>
    `<Relationship Id="rId${target ?? "none"}" Type="${TYPES}${type}"${target === null ? "" : ` Target="${target}"`}/>`;
  const relationsOf = (entries: string[]): string =>
    `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${entries.join("")}</Relationships>`;
  it("refuses a target left out, which names the body's folder, beside a real part", () =>
    inFolder(async (folder) => {
      const orders = [
        [typed("styles", null), typed("styles", "styles.xml")],
        [typed("styles", "styles.xml"), typed("styles", "")],
      ];
      await Promise.all(
        orders.map(async (entries) =>
          assert.rejects(
            readDocumentText(
              await wordWith(folder, said("本文"), {
                "word/_rels/document.xml.rels": relationsOf(entries),
                "word/styles.xml": emptyPart("styles"),
                word: emptyPart("styles"),
              }),
            ),
            refusesWith(RIVAL_PARTS_MESSAGE),
          ),
        ),
      );
    }));
  it("reads relationship files with no root as no relationships", () =>
    inFolder(async (folder) => {
      const compatibility = "http://schemas.openxmlformats.org/markup-compatibility/2006";
      const rootless = `<mc:AlternateContent xmlns:mc="${compatibility}"><mc:Fallback/></mc:AlternateContent>`;
      const body = await wordWith(folder, said("本文"), {
        "word/_rels/document.xml.rels": rootless,
      });
      assert.equal(await readDocumentText(body), "本文");
      // With no link to the body, Word opens nothing where mammoth reads its usual place.
      const unlinked = await wordWith(folder, said("本文"), { "_rels/.rels": rootless });
      await assert.rejects(readDocumentText(unlinked), refusesWith(PART_TARGET_MESSAGE));
    }));
  it("refuses rivals named beside a body kept in another folder, one from the root", () =>
    inFolder(async (folder) => {
      const file = await wordWith(
        folder,
        said("本文"),
        {
          "word/sub/_rels/body.xml.rels": relationsOf([
            typed("styles", "first.xml"),
            typed("styles", "/word/sub/second.xml"),
          ]),
          "word/sub/first.xml": emptyPart("styles"),
          "word/sub/second.xml": emptyPart("styles"),
        },
        "word/sub/body.xml",
      );
      await assert.rejects(readDocumentText(file), refusesWith(RIVAL_PARTS_MESSAGE));
    }));
});
