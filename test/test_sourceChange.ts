import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compareSource } from "../src/core/sourceChange.js";

const original = "第1条 出張する場合は、事前に申請する。\n第2条 日帰りの出張は、申請を要しない。\n";

describe("compareSource", () => {
  it("is unknown when either side is missing", () => {
    assert.equal(compareSource(undefined, original), "unknown");
    assert.equal(compareSource(original, null), "unknown");
    assert.equal(compareSource(undefined, null), "unknown");
  });

  it("ignores differences the article split does not see", () => {
    const variants = [
      original,
      original.replace(/\n/g, "\r\n"),
      `\n\n${original}\n\n`,
      original.replace("第2条", "  第2条"),
      original.replace(/\n$/, ""),
    ];
    variants.forEach((variant) => assert.equal(compareSource(original, variant), "unchanged"));
  });

  it("notices any change to what an article says or how it is numbered", () => {
    const edits = [
      original.replace("事前に", "事後に"),
      original.replace("第2条", "第3条"),
      original.replace("第2条", "第２条"),
      `${original}第3条 承認のない出張の旅費は支給しない。\n`,
      original.split("\n")[0],
      "",
    ];
    edits.forEach((edit) => assert.equal(compareSource(original, edit), "changed", edit));
  });

  it("treats an empty saved text as a real text", () => {
    assert.equal(compareSource("", ""), "unchanged");
    assert.equal(compareSource("", original), "changed");
  });
});
