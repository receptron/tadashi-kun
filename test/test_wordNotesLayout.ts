import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { htmlToReading } from "../src/core/htmlText.js";
import { readDocument } from "../src/node/readDocument.js";
import { BOOKMARK, inFolder, MAIN, tableStyles, wordWith } from "./wordFiles.js";

const STYLES = tableStyles(["Grid", "Plain"]);
const said = (text: string): string => `<w:r><w:t>${text}</w:t></w:r>`;
const paragraph = (inside: string): string => `<w:p>${inside}</w:p>`;
const oneCell = (style: string, text: string): string =>
  `<w:tbl><w:tblPr><w:tblStyle w:val="${style}"/></w:tblPr><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid>` +
  `<w:tr><w:tc>${paragraph(said(text))}</w:tc></w:tr></w:tbl>`;

type NoteKind = { kind: "footnote" | "endnote"; part: string };
const KINDS: NoteKind[] = [
  { kind: "footnote", part: "word/footnotes.xml" },
  { kind: "endnote", part: "word/endnotes.xml" },
];

const withNote = (folder: string, { kind, part }: NoteKind, id: string, noteBody: string) =>
  wordWith(
    folder,
    paragraph(said("第1条 申請する。") + `<w:r><w:${kind}Reference w:id="${id}"/></w:r>`),
    {
      [part]: `<w:${kind}s xmlns:w="${MAIN}"><w:${kind} w:id="${id}">${noteBody}</w:${kind}></w:${kind}s>`,
      "word/styles.xml": STYLES,
    },
  ).then(readDocument);

const tablesIn = (styles: string[]): string =>
  paragraph(said("注")) +
  ["国内", "☑", "海外"].map((text, index) => oneCell(styles[index] ?? "", text)).join("") +
  paragraph(said("以上"));

describe("Word notes in the layout", () => {
  KINDS.forEach((note) => {
    void it(`tells which table a box joins in a ${note.kind}`, () =>
      inFolder(async (folder) => {
        const a = await withNote(folder, note, "1", tablesIn(["Grid", "Grid", "Plain"]));
        const b = await withNote(folder, note, "1", tablesIn(["Grid", "Plain", "Plain"]));
        assert.equal(a.text, b.text);
        assert.notEqual(a.layout, b.layout);
      }));

    void it(`keeps the layout when only a ${note.kind}'s own number changes`, () =>
      inFolder(async (folder) => {
        const body = paragraph(said("国内☑"));
        assert.deepEqual(
          await withNote(folder, note, "7", body),
          await withNote(folder, note, "1", body),
        );
      }));
  });
});

describe("Word bookmarks in the layout", () => {
  it("keeps the layout when a bookmark sits inside a link", () =>
    inFolder(async (folder) => {
      const link = (inside: string): string =>
        paragraph(`<w:hyperlink w:anchor="abc">${inside}</w:hyperlink>`);
      const a = await readDocument(await wordWith(folder, link(said("国") + said("内"))));
      const b = await readDocument(
        await wordWith(folder, link(said("国") + BOOKMARK + said("内"))),
      );
      assert.deepEqual(b, a);
    }));

  it("reads a table with a bookmark between rows when no cell is merged", () =>
    inFolder(async (folder) => {
      const row = (text: string): string => `<w:tr><w:tc>${paragraph(said(text))}</w:tc></w:tr>`;
      const table = (between: string): string =>
        `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid>${row("国内")}${between}${row("☑")}</w:tbl>`;
      const plain = await readDocument(await wordWith(folder, table("")));
      assert.deepEqual(await readDocument(await wordWith(folder, table(BOOKMARK))), plain);
    }));
});

describe("touching tables in a web page", () => {
  it("keeps the layout when a blank paragraph comes between them", () => {
    const tables = (between: string): string =>
      `<table><tr><td>国内</table>${between}<table><tr><td>☑</table>`;
    assert.equal(htmlToReading(tables("<p></p>")).layout, htmlToReading(tables("")).layout);
  });
});
