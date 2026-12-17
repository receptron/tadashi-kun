import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { APART_STYLE_NAME, markApartTables } from "../src/core/wordTableJoins.js";
import { readDocument } from "../src/node/readDocument.js";
import { inFolder, MAIN, wordWith } from "./wordFiles.js";

const table = (styleId: string | null) => ({
  type: "table",
  styleId,
  styleName: null,
  children: [],
});
const paragraph = { type: "paragraph", children: [] };
const marks = (children: unknown[]): unknown[] => {
  const marked = markApartTables({ type: "document", children });
  if (typeof marked !== "object" || marked === null || !("children" in marked)) return [];
  return Array.isArray(marked.children) ? marked.children : [];
};
const apart = (element: unknown): boolean =>
  typeof element === "object" &&
  element !== null &&
  "styleName" in element &&
  element.styleName === APART_STYLE_NAME;

describe("markApartTables", () => {
  it("marks a table whose neighbour above has another style", () => {
    assert.deepEqual(marks([table("A"), table("B"), table("B")]).map(apart), [false, true, false]);
  });

  it("leaves tables with the same style, or with something between, unmarked", () => {
    assert.deepEqual(marks([table("A"), table("A"), paragraph, table("B")]).map(apart), [
      false,
      false,
      false,
      false,
    ]);
  });

  it("treats a table with no style as its own style", () => {
    assert.deepEqual(marks([table(null), table("A"), table(null)]).map(apart), [false, true, true]);
  });

  it("marks tables nested in cells", () => {
    const cell = { type: "tableCell", children: [table("A"), table("B")] };
    const [outer] = marks([{ ...table("X"), children: [{ type: "tableRow", children: [cell] }] }]);
    assert.deepEqual(JSON.stringify(outer).split(APART_STYLE_NAME).length - 1, 1);
  });

  it("returns anything that is not an element as it was", () => {
    [null, undefined, 3, "text", [], { children: [] }, { type: "document" }].forEach((value) =>
      assert.equal(markApartTables(value), value),
    );
  });

  it("leaves the element passed in untouched", () => {
    const children = [table("A"), table("B")];
    marks(children);
    assert.equal(children[1]?.styleName, null);
  });
});

const wordTable = (style: string, text: string): string =>
  `<w:tbl><w:tblPr><w:tblStyle w:val="${style}"/></w:tblPr><w:tblGrid><w:gridCol w:w="1800"/></w:tblGrid>` +
  `<w:tr><w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;

// The styles part a real Word file always has; mammoth cannot look up a table style without it.
const STYLES = `<w:styles xmlns:w="${MAIN}">${["Normal", "Grid", "Plain"].map((id) => `<w:style w:type="table" w:styleId="${id}"><w:name w:val="${id}"/></w:style>`).join("")}</w:styles>`;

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
