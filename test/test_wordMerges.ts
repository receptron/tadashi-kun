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
const cellWith = (properties: unknown[]) =>
  element("tc", [element("tcPr", properties), element("p")]);
const body = (...children: unknown[]) =>
  element("document", [element("body", [element("tbl", [element("tr", children)])])]);

describe("hasRowMerge", () => {
  it("finds a merge in force", () => {
    assert.equal(hasRowMerge(body(cellWith([element("vMerge")]))), true);
  });

  it("ignores a merge kept only as tracked history", () => {
    const history = element("tcPrChange", [element("tcPr", [element("vMerge")])]);
    assert.equal(hasRowMerge(body(cellWith([history]))), false);
  });

  it("finds a merge in force beside history", () => {
    const history = element("tcPrChange", [element("tcPr", [element("vMerge")])]);
    assert.equal(hasRowMerge(body(cellWith([history]), cellWith([element("vMerge")]))), true);
  });

  it("ignores a vMerge from another namespace, and a part with none", () => {
    assert.equal(hasRowMerge(body(cellWith([element("vMerge", [], "urn:other")]))), false);
    assert.equal(hasRowMerge(body(cellWith([]))), false);
  });
});
