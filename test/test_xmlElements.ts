import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasMoreElementsThan, MAX_PART_ELEMENTS } from "../src/core/xmlElements.js";

describe("hasMoreElementsThan", () => {
  it("counts start tags, empty ones included, up to the limit and past it", () => {
    const xml = '<a x="1"><b/><c>t</c></a>';
    assert.equal(hasMoreElementsThan(xml, 3), false);
    assert.equal(hasMoreElementsThan(xml, 2), true);
    assert.equal(hasMoreElementsThan("<w:p/>".repeat(5), 4), true);
    assert.equal(hasMoreElementsThan("<w:p/>".repeat(5), 5), false);
  });

  it("does not count end tags, comments, declarations, instructions or a trailing <", () => {
    const xml = '<?xml version="1.0"?><!DOCTYPE a><!-- c --><a></a><';
    assert.equal(hasMoreElementsThan(xml, 1), false);
    assert.equal(hasMoreElementsThan(xml, 0), true);
    assert.equal(hasMoreElementsThan("", 0), false);
    assert.equal(hasMoreElementsThan("text only", 0), false);
  });

  it("keeps the limit far above what Word files use", () => {
    assert.equal(MAX_PART_ELEMENTS, 300_000);
  });
});
