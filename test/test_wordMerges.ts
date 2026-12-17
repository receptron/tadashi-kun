import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scanTables } from "../src/core/wordMerges.js";
import { definedTableStyles } from "../src/core/wordTableStyles.js";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const element = (
  local: string,
  children: unknown[] = [],
  attributes: Record<string, string> = {},
  namespace = W,
) => ({
  type: "element",
  name: `{${namespace}}${local}`,
  attributes: Object.fromEntries(
    Object.entries(attributes).map(([key, value]) => [`{${W}}${key}`, value]),
  ),
  children,
});
const vMerge = (value?: string) => element("vMerge", [], value === undefined ? {} : { val: value });
const cellWith = (properties: unknown[]) =>
  element("tc", [element("tcPr", properties), element("p")]);
const row = (...cells: unknown[]) => element("tr", cells);
const deletedRow = (...cells: unknown[]) =>
  element("tr", [element("trPr", [element("del")]), ...cells]);
const table = (rows: unknown[], properties: unknown[] = []) =>
  element("tbl", [element("tblPr", properties), ...rows]);
const body = (...children: unknown[]) => element("document", [element("body", children)]);
const facts = (...children: unknown[]) => scanTables(body(...children));

describe("scanTables merges", () => {
  it("finds a merge in force", () => {
    assert.equal(facts(table([row(cellWith([vMerge("restart")]))])).mergesRows, true);
  });

  it("ignores a merge kept only as tracked history", () => {
    const history = element("tcPrChange", [element("tcPr", [vMerge("restart")])]);
    assert.equal(facts(table([row(cellWith([history]))])).mergesRows, false);
    assert.equal(facts(table([row(cellWith([history]), cellWith([vMerge()]))])).mergesRows, true);
  });

  it("ignores a merge in a row deleted under tracked changes", () => {
    assert.equal(facts(table([deletedRow(cellWith([vMerge("restart")]))])).mergesRows, false);
    const live = table([
      deletedRow(cellWith([vMerge("restart")])),
      row(cellWith([vMerge("restart")])),
    ]);
    assert.equal(facts(live).mergesRows, true);
  });

  it("ignores a vMerge from another namespace, and a part with none", () => {
    const foreign = element("vMerge", [], {}, "urn:other");
    assert.equal(facts(table([row(cellWith([foreign]))])).mergesRows, false);
    assert.equal(facts(table([row(cellWith([]))])).mergesRows, false);
  });
});

describe("scanTables merges continuing across tables", () => {
  const first = table([row(cellWith([vMerge("restart")]))]);
  it("finds a continuation in the first row of a table right after another", () => {
    [undefined, "continue"].forEach((value) =>
      assert.equal(
        facts(first, table([row(cellWith([vMerge(value)]))])).continuesAcrossTables,
        true,
        value,
      ),
    );
  });

  it("looks past bookmarks between the tables and past a deleted first row", () => {
    const second = table([deletedRow(cellWith([])), row(cellWith([vMerge()]))]);
    assert.equal(facts(first, element("bookmarkStart"), second).continuesAcrossTables, true);
  });

  it("passes a restart, a later row, or a table with a paragraph above it", () => {
    assert.equal(
      facts(first, table([row(cellWith([vMerge("restart")]))])).continuesAcrossTables,
      false,
    );
    assert.equal(
      facts(first, table([row(cellWith([])), row(cellWith([vMerge()]))])).continuesAcrossTables,
      false,
    );
    assert.equal(
      facts(first, element("p"), table([row(cellWith([vMerge()]))])).continuesAcrossTables,
      false,
    );
  });
});

describe("scanTables floating", () => {
  const floats = [element("tblpPr")];
  it("marks each table placed at a set position, in document order", () => {
    assert.equal(
      facts(table([row()], floats), table([row()]), table([row()], floats)).floating,
      "f-f",
    );
  });

  it("orders a nested table after the table holding it", () => {
    const outer = table([row(element("tc", [table([row()], floats)]))]);
    assert.equal(facts(outer, table([row()])).floating, "-f-");
  });

  it("ignores a position kept only as tracked history", () => {
    const history = element("tblPrChange", [element("tblPr", floats)]);
    assert.equal(facts(table([row()], [history])).floating, "-");
  });
});

describe("definedTableStyles", () => {
  it("lists table styles with or without a name, and nothing else", () => {
    const styles = element("styles", [
      element("style", [], { type: "table", styleId: "X" }),
      element("style", [element("name", [], { val: "Grid" })], { type: "table", styleId: "Grid" }),
      element("style", [], { type: "paragraph", styleId: "Normal" }),
      element("style", [], { type: "table" }),
    ]);
    assert.deepEqual(definedTableStyles(styles), ["X", "Grid"]);
  });
});
