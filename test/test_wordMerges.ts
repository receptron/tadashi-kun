import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasRowMerge } from "../src/core/wordMerges.js";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const element = (local: string, children: unknown[] = [], namespace = W) => ({
  type: "element",
  name: `{${namespace}}${local}`,
  attributes: {},
  children,
});
const merge = element("vMerge");
const cellWith = (properties: unknown[], inside: unknown[] = []) =>
  element("tc", [element("tcPr", properties), element("p"), ...inside]);
const row = (...cells: unknown[]) => element("tr", cells);
const deletedRow = (...cells: unknown[]) =>
  element("tr", [element("trPr", [element("del")]), ...cells]);
const table = (...rows: unknown[]) => element("tbl", [element("tblPr"), ...rows]);
const body = (...children: unknown[]) => element("document", [element("body", children)]);

describe("hasRowMerge", () => {
  it("finds a merge in force", () => {
    assert.equal(hasRowMerge(body(table(row(cellWith([merge]))))), true);
  });

  it("ignores a merge kept only as tracked history, but not one beside it", () => {
    const history = element("tcPrChange", [element("tcPr", [merge])]);
    assert.equal(hasRowMerge(body(table(row(cellWith([history]))))), false);
    assert.equal(hasRowMerge(body(table(row(cellWith([history]), cellWith([merge]))))), true);
  });

  it("ignores a merge in a row deleted under tracked changes, and in tables nested in one", () => {
    assert.equal(hasRowMerge(body(table(deletedRow(cellWith([merge]))))), false);
    const nested = table(row(cellWith([merge])), row(cellWith([merge])));
    assert.equal(hasRowMerge(body(table(deletedRow(cellWith([], [nested]))))), false);
    assert.equal(hasRowMerge(body(table(deletedRow(cellWith([])), row(cellWith([merge]))))), true);
  });

  it("does not take a deletion kept as history for a deleted row", () => {
    const oldDeletion = element("trPrChange", [element("trPr", [element("del")])]);
    const row_ = element("tr", [element("trPr", [oldDeletion]), cellWith([merge])]);
    assert.equal(hasRowMerge(body(table(row_))), true);
  });

  it("ignores a vMerge from another namespace, and a part with none", () => {
    assert.equal(
      hasRowMerge(body(table(row(cellWith([element("vMerge", [], "urn:other")]))))),
      false,
    );
    assert.equal(hasRowMerge(body(table(row(cellWith([]))))), false);
  });
});
