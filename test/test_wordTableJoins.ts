import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CELL_MERGING_MESSAGE, TOUCHING_TABLES_MESSAGE } from "../src/core/wordMessages.js";
import { hasTouchingTables } from "../src/core/wordTableJoins.js";
import { readDocument } from "../src/node/readDocument.js";
import { BOOKMARK, inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const table = { type: "table", children: [] };
const paragraph = { type: "paragraph", children: [] };
const bookmark = { type: "bookmarkStart", name: "x" };
const documentOf = (children: unknown[], noteBodies: unknown[][] = []) => ({
  type: "document",
  children,
  notes: {
    _notes: Object.fromEntries(
      noteBodies.map((body, index) => [
        String(index),
        { type: "note", noteType: "footnote", noteId: String(index), body },
      ]),
    ),
  },
});

describe("hasTouchingTables", () => {
  it("finds two tables with nothing, or only a bookmark, between them", () => {
    assert.equal(hasTouchingTables(documentOf([table, table])), true);
    assert.equal(hasTouchingTables(documentOf([table, bookmark, table])), true);
  });

  it("passes tables with a paragraph, or anything else shown, between them", () => {
    assert.equal(hasTouchingTables(documentOf([table, paragraph, table])), false);
    assert.equal(
      hasTouchingTables(documentOf([table, { type: "run", children: [] }, table])),
      false,
    );
  });

  it("finds them nested in a cell, and in a note", () => {
    const cell = { type: "tableCell", children: [table, table] };
    const outer = { type: "table", children: [{ type: "tableRow", children: [cell] }] };
    assert.equal(hasTouchingTables(documentOf([outer])), true);
    assert.equal(hasTouchingTables(documentOf([paragraph], [[table, table]])), true);
    assert.equal(hasTouchingTables(documentOf([paragraph], [[table, paragraph, table]])), false);
    const nestedPair = (between: unknown[]) => ({
      type: "table",
      children: [
        {
          type: "tableRow",
          children: [{ type: "tableCell", children: [table, ...between, table] }],
        },
      ],
    });
    assert.equal(
      hasTouchingTables(documentOf([paragraph], [[nestedPair([bookmark, bookmark])]])),
      true,
    );
    assert.equal(
      hasTouchingTables(documentOf([paragraph], [[nestedPair([bookmark, paragraph])]])),
      false,
    );
  });

  it("passes anything that is not a document", () => {
    [null, undefined, 3, "text", [], { children: [table, table] }].forEach((value) =>
      assert.equal(hasTouchingTables(value), false),
    );
  });
});

const wordTable = (text: string, style = ""): string =>
  `<w:tbl><w:tblPr>${style === "" ? "" : `<w:tblStyle w:val="${style}"/>`}</w:tblPr><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid>` +
  `<w:tr><w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
const EMPTY_PARAGRAPH = "<w:p/>";

describe("Word tables with nothing between them", () => {
  it("refuses them, with or without a bookmark between", () =>
    inFolder(async (folder) => {
      await Promise.all(
        ["", BOOKMARK].map(async (between) =>
          assert.rejects(
            readDocument(
              await wordWith(
                folder,
                wordTable("国内") + between + wordTable("☑") + EMPTY_PARAGRAPH,
              ),
            ),
            refusesWith(TOUCHING_TABLES_MESSAGE),
          ),
        ),
      );
    }));

  it("refuses them in a footnote", () =>
    inFolder(async (folder) => {
      const notes = `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1">${wordTable("国内")}${wordTable("☑")}<w:p/></w:footnote></w:footnotes>`;
      const body =
        '<w:p><w:r><w:t>第1条</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>';
      await assert.rejects(
        readDocument(await wordWith(folder, body, { "word/footnotes.xml": notes })),
        refusesWith(TOUCHING_TABLES_MESSAGE),
      );
    }));

  it("reads them with an empty paragraph between, each its own table", () =>
    inFolder(async (folder) => {
      const reading = await readDocument(
        await wordWith(
          folder,
          wordTable("国内") + EMPTY_PARAGRAPH + wordTable("☑") + EMPTY_PARAGRAPH,
        ),
      );
      assert.match(reading.text, /国内/);
      assert.match(reading.text, /☑/);
    }));
});

const mergedRows = (between: string): string =>
  '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="1800"/><w:gridCol w:w="1800"/></w:tblGrid>' +
  '<w:tr><w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>国内</w:t></w:r></w:p></w:tc>' +
  "<w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc></w:tr>" +
  between +
  "<w:tr><w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p/></w:tc>" +
  "<w:tc><w:p><w:r><w:t>☑</w:t></w:r></w:p></w:tc></w:tr></w:tbl>";

describe("Word tables mammoth cannot merge", () => {
  it("refuses a table with a bookmark between its rows", () =>
    inFolder(async (folder) => {
      await assert.rejects(
        readDocument(await wordWith(folder, mergedRows(BOOKMARK))),
        refusesWith(CELL_MERGING_MESSAGE),
      );
    }));

  it("refuses it when a later part has no merge of its own", () =>
    inFolder(async (folder) => {
      const notes = `<w:footnotes xmlns:w="${MAIN}"><w:footnote w:id="1"><w:p/></w:footnote></w:footnotes>`;
      await assert.rejects(
        readDocument(await wordWith(folder, mergedRows(BOOKMARK), { "word/footnotes.xml": notes })),
        refusesWith(CELL_MERGING_MESSAGE),
      );
    }));

  it("reads the same table without one", () =>
    inFolder(async (folder) => {
      const reading = await readDocument(await wordWith(folder, mergedRows("")));
      assert.match(reading.text, /☑/);
    }));
});
