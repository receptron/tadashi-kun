import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  droppedElements,
  droppedElementsMessage,
  losesCellMerging,
} from "../src/core/wordMessages.js";

describe("droppedElements", () => {
  it("names each element mammoth dropped, once", () => {
    const messages = [
      { type: "warning", message: "An unrecognised element was ignored: w:ruby" },
      { type: "warning", message: "An unrecognised element was ignored: w:ruby" },
      { type: "warning", message: "An unrecognised element was ignored: w:customXml" },
    ];
    assert.deepEqual(droppedElements(messages), ["w:ruby", "w:customXml"]);
    const symbol =
      "A w:sym element with an unsupported character was ignored: char 2264 in font MS Mincho";
    assert.deepEqual(droppedElements([{ type: "warning", message: symbol }]), ["w:sym"]);
  });

  it("ignores other messages and an empty list", () => {
    assert.deepEqual(droppedElements([]), []);
    const other = { type: "warning", message: "Unrecognised paragraph style: Heading 9" };
    assert.deepEqual(droppedElements([other]), []);
  });

  it("explains how to get a readable file", () => {
    assert.match(droppedElementsMessage(["w:ruby"]), /w:ruby.*PDF かテキストで保存し直して/);
  });
});

describe("losesCellMerging", () => {
  const warning = (message: string) => ({ type: "warning", message });

  it("tells when mammoth gave up on a table's merged cells", () => {
    [
      "unexpected non-row element in table, cell merging may be incorrect",
      "unexpected non-cell element in table row, cell merging may be incorrect",
    ].forEach((message) =>
      assert.equal(losesCellMerging([warning("other"), warning(message)]), true),
    );
  });

  it("passes other messages and none", () => {
    assert.equal(losesCellMerging([]), false);
    assert.equal(losesCellMerging([warning("An unrecognised element was ignored: w:ruby")]), false);
  });
});
