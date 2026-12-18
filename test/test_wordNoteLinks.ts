import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DROPPED_TEXT_MESSAGE, losesNote, readStory } from "../src/core/wordReadPlaces.js";
import { readDocument } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const TEXT = "<w:r><w:t>隠れた第2条</w:t></w:r>";
const document = (inside: string): string =>
  `<w:document xmlns:w="${MAIN}"><w:body><w:p><w:r><w:t>第1条 前。</w:t></w:r>${inside}</w:p></w:body></w:document>`;
const reference = (kind: string, id: string): string =>
  `<w:r><w:${kind}Reference w:id="${id}"/></w:r>`;
const notesPart = (kind: string, entries: string): string =>
  `<w:${kind}s xmlns:w="${MAIN}">${entries}</w:${kind}s>`;
const entry = (kind: string, id: string | null, inside: string): string =>
  `<w:${kind}${id === null ? "" : ` w:id="${id}"`}><w:p>${inside}</w:p></w:${kind}>`;
const readsOf = async (xml: string, role: "document" | "footnotes" | "endnotes") =>
  readStory(await readWordTree(xml), role);

describe("readStory gathers the references the document makes", () => {
  it("records each live reference by kind and number", async () => {
    const story = await readsOf(
      document(reference("footnote", "1") + reference("endnote", "1")),
      "document",
    );
    assert.deepEqual(story.references, ["footnote:1", "endnote:1"]);
  });
  it("leaves out a deleted or moved-away reference, which shows no note", async () => {
    const hidden = ["del", "moveFrom"].map(
      (wrapper) => `<w:${wrapper}>${reference("footnote", "1")}</w:${wrapper}>`,
    );
    const stories = await Promise.all(
      hidden.map((inside) => readsOf(document(inside), "document")),
    );
    assert.deepEqual(
      stories.map((story) => story.references),
      [[], []],
    );
  });
  it("records no reference made outside the document", async () => {
    const notes = notesPart("footnote", entry("footnote", "1", reference("footnote", "2")));
    assert.deepEqual((await readsOf(notes, "footnotes")).references, []);
  });
});

describe("readStory and a row deletion that is not the row's own", () => {
  const row = (properties: string): string =>
    `<w:tbl><w:tr><w:trPr>${properties}</w:trPr><w:tc><w:p>${reference("footnote", "1")}</w:p></w:tc></w:tr></w:tbl>`;
  it("keeps the reference when the deletion is only in the row's history, or foreign", async () => {
    const properties = [
      '<w:trPrChange w:id="1"><w:trPr><w:del w:id="2" w:author="a"/></w:trPr></w:trPrChange>',
      '<x:del xmlns:x="urn:example:other"/>',
    ];
    const stories = await Promise.all(
      properties.map((inside) => readsOf(document(`</w:p>${row(inside)}<w:p>`), "document")),
    );
    assert.deepEqual(
      stories.map((story) => story.references),
      [["footnote:1"], ["footnote:1"]],
    );
  });
});

describe("readStory and a deleted table row", () => {
  const row = (properties: string, inside: string): string =>
    `<w:tr><w:trPr>${properties}</w:trPr><w:tc><w:p>${inside}</w:p></w:tc></w:tr>`;
  const table = (rows: string): string => `<w:tbl>${rows}</w:tbl>`;
  const DELETED = '<w:cantSplit/><w:del w:id="9" w:author="a"/>';
  it("leaves out a reference in a deleted row, of either kind, after other row settings", async () => {
    const xml = (kind: string) =>
      document(`</w:p>${table(row(DELETED, reference(kind, "1")))}<w:p>`);
    const stories = await Promise.all(
      ["footnote", "endnote"].map((kind) => readsOf(xml(kind), "document")),
    );
    assert.deepEqual(
      stories.map((story) => story.references),
      [[], []],
    );
  });
  it("leaves out every reference in a deleted row, nested live rows included", async () => {
    const inner = table(row("", reference("endnote", "2")));
    const deleted = row(DELETED, reference("footnote", "2") + `</w:p>${inner}<w:p>`);
    const xml = document(
      `${reference("footnote", "1")}</w:p>${table(deleted)}<w:p>${reference("endnote", "1")}`,
    );
    assert.deepEqual((await readsOf(xml, "document")).references, ["footnote:1", "endnote:1"]);
  });
  it("keeps a reference in a row whose cell, not the row, holds a deletion", async () => {
    const cellDeletion = `<w:tr><w:tc><w:del w:id="9" w:author="a"/><w:p>${reference("endnote", "1")}</w:p></w:tc></w:tr>`;
    const xml = document(`</w:p>${table(cellDeletion)}<w:p>`);
    assert.deepEqual((await readsOf(xml, "document")).references, ["endnote:1"]);
  });
  it("keeps a reference in a live row, and one before or nested beside a deleted row", async () => {
    const nested = table(row("", "") + row(DELETED, ""));
    const xml = document(
      `${reference("footnote", "1")}</w:p>${table(row("", reference("footnote", "2") + `</w:p>${nested}<w:p>`))}<w:p>`,
    );
    assert.deepEqual((await readsOf(xml, "document")).references, ["footnote:1", "footnote:2"]);
  });
});

describe("readStory gathers the notes a part holds", () => {
  it("says which notes hold something to show", async () => {
    const xml = notesPart(
      "endnote",
      entry("endnote", "1", TEXT) +
        entry("endnote", "2", "<w:r><w:t> </w:t></w:r>") +
        entry("endnote", "3", '<w:r><w:sym w:char="F0FC"/></w:r>') +
        entry("endnote", null, TEXT),
    );
    assert.deepEqual((await readsOf(xml, "endnotes")).notes, [
      { key: "endnote:1", holdsContent: true },
      { key: "endnote:2", holdsContent: false },
      { key: "endnote:3", holdsContent: true },
      { key: null, holdsContent: true },
    ]);
  });
  it("does not count a separator line as a note", async () => {
    const xml = notesPart(
      "footnote",
      '<w:footnote w:type="separator" w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>',
    );
    assert.deepEqual((await readsOf(xml, "footnotes")).notes, []);
  });
});

describe("losesNote, a note shown only where the document refers to it", () => {
  const shown = { key: "footnote:1", holdsContent: true };
  it("keeps a note the document refers to, and an empty one it does not", () => {
    assert.equal(losesNote(["footnote:1"], [shown]), false);
    assert.equal(losesNote([], [{ key: "footnote:2", holdsContent: false }]), false);
    assert.equal(losesNote([], []), false);
  });
  it("loses a note nothing refers to wherever it sits in the list", () => {
    const later = { key: "footnote:2", holdsContent: true };
    assert.equal(losesNote(["footnote:2"], [shown, later]), true);
    assert.equal(losesNote(["footnote:1"], [shown, later]), true);
  });
  it("loses a note nothing refers to, of the other kind, or without one number", () => {
    assert.equal(losesNote([], [shown]), true);
    assert.equal(losesNote(["endnote:1"], [shown]), true);
    assert.equal(losesNote(["footnote:1"], [shown, { key: null, holdsContent: true }]), true);
  });
});

const RELATIONSHIPS = [
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
  ...["footnote", "endnote"].map(
    (kind) =>
      `<Relationship Id="r${kind}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}s" Target="${kind}s.xml"/>`,
  ),
  "</Relationships>",
].join("");
const withNotes = (folder: string, kind: string, body: string) =>
  wordWith(folder, `<w:p>${body}</w:p>`, {
    [`word/${kind}s.xml`]: notesPart(kind, entry(kind, "1", TEXT) + entry(kind, "2", TEXT)),
    "word/_rels/document.xml.rels": RELATIONSHIPS,
  });

describe("readDocument on a note nothing refers to", () => {
  it("reads every note when the document refers to each", () =>
    inFolder(async (folder) => {
      const kinds = ["footnote", "endnote"];
      const texts = await Promise.all(
        kinds.map(async (kind) => {
          const docx = await withNotes(folder, kind, reference(kind, "1") + reference(kind, "2"));
          return (await readDocument(docx)).text;
        }),
      );
      texts.forEach((text) => assert.equal(text.split("隠れた第2条").length, 3, text));
    }));

  it("refuses a footnote or an endnote the document never refers to", () =>
    inFolder(async (folder) => {
      const cases = ["footnote", "endnote"].flatMap((kind) =>
        ["1", "2"].map((id) => ({ kind, id })),
      );
      await Promise.all(
        cases.map(async ({ kind, id }) => {
          const docx = await withNotes(folder, kind, reference(kind, id));
          await assert.rejects(readDocument(docx), refusesWith(DROPPED_TEXT_MESSAGE), kind + id);
        }),
      );
    }));

  it("refuses a footnote nothing refers to beside an endnote that is referred to", () =>
    inFolder(async (folder) => {
      const docx = await wordWith(folder, `<w:p>${reference("endnote", "1")}</w:p>`, {
        "word/footnotes.xml": notesPart("footnote", entry("footnote", "1", TEXT)),
        "word/endnotes.xml": notesPart("endnote", entry("endnote", "1", TEXT)),
        "word/_rels/document.xml.rels": RELATIONSHIPS,
      });
      await assert.rejects(readDocument(docx), refusesWith(DROPPED_TEXT_MESSAGE));
    }));

  it("refuses a note referred to only from a deleted table row", () =>
    inFolder(async (folder) => {
      const deletedRow = (kind: string): string =>
        `<w:tbl><w:tr><w:trPr><w:del w:id="9" w:author="a"/></w:trPr><w:tc><w:p>${reference(kind, "1")}</w:p></w:tc></w:tr></w:tbl>`;
      await Promise.all(
        ["footnote", "endnote"].map(async (kind) => {
          const docx = await wordWith(
            folder,
            `<w:p/>${deletedRow(kind)}<w:p>${reference(kind, "2")}</w:p>`,
            {
              [`word/${kind}s.xml`]: notesPart(
                kind,
                entry(kind, "1", TEXT) + entry(kind, "2", TEXT),
              ),
              "word/_rels/document.xml.rels": RELATIONSHIPS,
            },
          );
          await assert.rejects(readDocument(docx), refusesWith(DROPPED_TEXT_MESSAGE), kind);
        }),
      );
    }));
});
