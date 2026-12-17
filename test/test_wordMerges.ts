import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { losesRowMerges } from "../src/core/wordMerges.js";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const element = (local: string, children: unknown[] = [], namespace = W) => ({
  type: "element",
  name: `{${namespace}}${local}`,
  attributes: {},
  children,
});
const cell = (merged: boolean) =>
  element("tc", merged ? [element("tcPr", [element("vMerge")])] : [element("p")]);
const row = (merged: boolean) => element("tr", [cell(merged)]);
const table = (between: unknown[], merged: boolean) =>
  element("tbl", [element("tblPr"), element("tblGrid"), row(merged), ...between, row(merged)]);
const body = (...children: unknown[]) => element("document", [element("body", children)]);
const BOOKMARK = element("bookmarkStart");

describe("losesRowMerges", () => {
  it("finds a merged table with something mammoth reads between its rows", () => {
    assert.equal(losesRowMerges(body(table([BOOKMARK], true))), true);
  });

  it("finds one between cells of a row", () => {
    const interrupted = element("tbl", [
      element("tr", [cell(true), BOOKMARK, cell(false)]),
      row(true),
    ]);
    assert.equal(losesRowMerges(body(interrupted)), true);
  });

  it("passes a merged table with only what mammoth reads past between rows", () => {
    ["bookmarkEnd", "proofErr", "commentRangeStart", "trPr"].forEach((local) =>
      assert.equal(losesRowMerges(body(table([element(local)], true))), false, local),
    );
  });

  it("passes an interrupted table with no merge, beside a merged one", () => {
    assert.equal(
      losesRowMerges(body(table([BOOKMARK], false), element("p"), table([], true))),
      false,
    );
  });

  it("judges a nested table on its own", () => {
    const nested = table([BOOKMARK], false);
    const outer = element("tbl", [element("tr", [element("tc", [nested])]), row(true)]);
    assert.equal(losesRowMerges(body(outer)), false);
    const mergedInside = element("tbl", [
      element("tr", [element("tc", [table([BOOKMARK], true)])]),
    ]);
    assert.equal(losesRowMerges(body(mergedInside)), true);
    const mergedAround = element("tbl", [
      row(true),
      element("tr", [element("tc", [nested])]),
      row(true),
    ]);
    assert.equal(losesRowMerges(body(mergedAround)), false);
  });

  it("counts an element from another namespace as an interruption", () => {
    assert.equal(losesRowMerges(body(table([element("tr", [], "urn:other")], true))), true);
  });

  it("finds nothing in a part with no table", () => {
    assert.equal(losesRowMerges(body(element("p", [element("vMerge")]))), false);
  });
});
