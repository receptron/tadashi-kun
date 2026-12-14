import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { compareSource, sourceDigest } from "../src/core/sourceChange.js";

const original = "第1条 出張する場合は、事前に申請する。\n第2条 日帰りの出張は、申請を要しない。\n";

describe("compareSource", () => {
  it("is unknown when either side is missing", () => {
    assert.equal(compareSource(undefined, original), "unknown");
    assert.equal(compareSource(sourceDigest(original), null), "unknown");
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
    variants.forEach((variant) =>
      assert.equal(compareSource(sourceDigest(original), variant), "unchanged"),
    );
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
    edits.forEach((edit) =>
      assert.equal(compareSource(sourceDigest(original), edit), "changed", edit),
    );
  });

  it("treats an empty text as a real text", () => {
    assert.equal(compareSource(sourceDigest(""), ""), "unchanged");
    assert.equal(compareSource(sourceDigest(""), original), "changed");
  });

  it("reads a digest it does not recognise as unknown, not as a change", () => {
    assert.equal(compareSource("other-method:1234", original), "unknown");
    assert.equal(compareSource("", original), "unknown");
  });

  it("keeps no article text in the digest", () => {
    const digest = sourceDigest(original);
    assert.doesNotMatch(digest, /出張|申請/);
    assert.ok(digest.length < original.length);
  });

  it("gives a different digest to every one-character edit of the text", () => {
    const replacements = ["あ", "A", "1", "、", "第", "条"];
    const edited = Array.from(original).flatMap((__, index) =>
      replacements.map((char) => original.slice(0, index) + char + original.slice(index + 1)),
    );
    const changed = edited.filter(
      (text) => compareSource(sourceDigest(original), text) === "changed",
    );
    const digests = new Set(changed.map(sourceDigest));
    assert.equal(digests.size, changed.length);
  });
});
