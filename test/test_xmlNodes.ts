import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasMoreNodesThan, looksLikeXml, MAX_PART_NODES } from "../src/core/xmlNodes.js";

const nodes = (xml: string): number =>
  Array.from({ length: xml.length + 2 }, (__, max) => max).find(
    (max) => !hasMoreNodesThan(xml, max),
  ) ?? -1;

describe("hasMoreNodesThan", () => {
  it("counts start tags, empty ones, attributes, comments, instructions, CDATA and DOCTYPE", () => {
    assert.equal(nodes('<a x="1" y="2"><b/><c>t</c></a>'), 5);
    assert.equal(nodes("<w:p/>".repeat(5)), 5);
    assert.equal(nodes('<?xml version="1.0"?>'), 2);
    assert.equal(nodes("<!DOCTYPE a><!-- c --><![CDATA[x]]>"), 3);
  });

  it("does not count end tags or text without markup", () => {
    assert.equal(nodes("</a></b>"), 0);
    assert.equal(nodes("text only"), 0);
    assert.equal(nodes(""), 0);
  });

  it("errs high: markup inside comments and '=' in text count, and so does a trailing <", () => {
    assert.equal(nodes("<!-- <b/> -->"), 2);
    assert.equal(nodes("<a>1=1</a>"), 2);
    assert.equal(nodes("<a/><"), 2);
  });

  it("answers at the limit and one past it", () => {
    assert.equal(hasMoreNodesThan("<a/><b/>", 2), false);
    assert.equal(hasMoreNodesThan("<a/><b/>", 1), true);
    assert.equal(MAX_PART_NODES, 500_000);
  });
});

describe("looksLikeXml", () => {
  it("takes markup after an optional byte order mark and XML whitespace", () => {
    ["<a/>", "\uFEFF<a/>", " \t\r\n<?xml?>"].forEach((text) =>
      assert.equal(looksLikeXml(text), true),
    );
  });

  it("leaves images, fonts and other files alone", () => {
    ["BM<<<<", "\u0089PNG<a/>", "", "x<a/>", "\u00a0<a/>"].forEach((text) =>
      assert.equal(looksLikeXml(text), false, JSON.stringify(text)),
    );
  });
});
