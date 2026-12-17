import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { htmlToReading } from "../src/core/htmlText.js";
import { readDocument } from "../src/node/readDocument.js";
import { BOOKMARK, inFolder, MAIN, tableStyles, wordWith } from "./wordFiles.js";

const STYLES = tableStyles(["Grid", "Plain"]);
const said = (text: string): string => `<w:r><w:t>${text}</w:t></w:r>`;
const paragraph = (inside: string): string => `<w:p>${inside}</w:p>`;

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

describe("Word notes in the layout", () => {
  KINDS.forEach((note) => {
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
