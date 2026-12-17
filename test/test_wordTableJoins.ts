import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  APART_STYLE_NAME,
  JOINED_STYLE_NAME,
  markApartTables,
} from "../src/core/wordTableJoins.js";
import { readDocument } from "../src/node/readDocument.js";
import { CELL_MERGING_MESSAGE } from "../src/core/wordMessages.js";
import { BOOKMARK, inFolder, MAIN, refusesWith, tableStyles, wordWith } from "./wordFiles.js";

// A table whose style the file defines carries its name; one naming an undefined style has none.
const table = (styleId: string | null, defined = styleId !== null) => ({
  type: "table",
  styleId,
  styleName: defined ? `style ${styleId ?? ""}` : null,
  children: [],
});
const paragraph = { type: "paragraph", children: [] };
const marks = (children: unknown[]): unknown[] => {
  const marked = markApartTables({ type: "document", children });
  if (typeof marked !== "object" || marked === null || !("children" in marked)) return [];
  return Array.isArray(marked.children) ? marked.children : [];
};
const MARKS: Record<string, string> = {
  [APART_STYLE_NAME]: "apart",
  [JOINED_STYLE_NAME]: "joined",
};
const markOf = (element: unknown): string =>
  typeof element === "object" &&
  element !== null &&
  "styleName" in element &&
  typeof element.styleName === "string"
    ? (MARKS[element.styleName] ?? "other")
    : "-";

describe("markApartTables", () => {
  it("marks each table touching the one above as joined or apart by style", () => {
    assert.deepEqual(marks([table("A"), table("B"), table("B")]).map(markOf), [
      "-",
      "apart",
      "joined",
    ]);
  });

  it("leaves a table with something above it unmarked", () => {
    assert.deepEqual(marks([table("A"), paragraph, table("A")]).map(markOf), ["-", "-", "-"]);
  });

  it("joins tables with no style, and parts them from a styled one", () => {
    assert.deepEqual(marks([table(null), table(null), table("A"), table(null)]).map(markOf), [
      "-",
      "joined",
      "apart",
      "apart",
    ]);
  });

  it("treats a style the file does not define as no style", () => {
    assert.deepEqual(marks([table(null), table("Grid", false)]).map(markOf), ["-", "joined"]);
    assert.deepEqual(marks([table("Grid", false), table("Grid")]).map(markOf), ["-", "apart"]);
  });

  it("marks tables nested in cells", () => {
    const cell = { type: "tableCell", children: [table("A"), table("B")] };
    const [outer] = marks([{ ...table("X"), children: [{ type: "tableRow", children: [cell] }] }]);
    assert.deepEqual(JSON.stringify(outer).split(APART_STYLE_NAME).length - 1, 1);
  });

  it("does not take a style that shares a mark's name for the mark", () => {
    const named = (name: string) => ({ ...table("A"), styleName: name });
    assert.deepEqual(marks([named(APART_STYLE_NAME), named(JOINED_STYLE_NAME)]).map(markOf), [
      "-",
      "joined",
    ]);
  });

  it("returns anything that is not an element as it was", () => {
    [null, undefined, 3, "text", [], { children: [] }, { type: "document" }].forEach((value) =>
      assert.equal(markApartTables(value), value),
    );
  });

  it("leaves the element passed in untouched", () => {
    const children = [table("A"), table("B")];
    marks(children);
    assert.equal(children[1]?.styleName, "style B");
  });
});

const wordTable = (style: string, text: string): string =>
  `<w:tbl><w:tblPr><w:tblStyle w:val="${style}"/></w:tblPr><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid>` +
  `<w:tr><w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;

const STYLES = tableStyles(["Normal", "Grid", "Plain"]);

describe("Word tables that touch", () => {
  const read = (folder: string, styles: string[]) =>
    wordWith(
      folder,
      ["国内", "☑", "海外"].map((text, i) => wordTable(styles[i] ?? "", text)).join(""),
      { "word/styles.xml": STYLES },
    ).then(readDocument);

  it("tells which table Word joins a box to by the tables' styles", () =>
    inFolder(async (folder) => {
      const [a, b] = [
        await read(folder, ["Normal", "Normal", "Grid"]),
        await read(folder, ["Normal", "Grid", "Grid"]),
      ];
      assert.equal(a.text, b.text);
      assert.notEqual(a.layout, b.layout);
    }));

  it("keeps the layout when every touching table changes to one other style", () =>
    inFolder(async (folder) => {
      assert.deepEqual(
        await read(folder, ["Grid", "Grid", "Grid"]),
        await read(folder, ["Plain", "Plain", "Plain"]),
      );
    }));
});

describe("Word tables with bookmarks between them", () => {
  const read = (folder: string, styles: string[]) =>
    wordWith(
      folder,
      ["国内", "☑", "海外"].map((text, i) => wordTable(styles[i] ?? "", text)).join(BOOKMARK),
      { "word/styles.xml": STYLES },
    ).then(readDocument);

  it("still tells which table Word joins a box to", () =>
    inFolder(async (folder) => {
      const [a, b] = [
        await read(folder, ["Normal", "Normal", "Grid"]),
        await read(folder, ["Normal", "Grid", "Grid"]),
      ];
      assert.equal(a.text, b.text);
      assert.notEqual(a.layout, b.layout);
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
