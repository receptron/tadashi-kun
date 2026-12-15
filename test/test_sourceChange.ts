import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { compareSource, sourceDigest } from "../src/core/sourceChange.js";
import { examplePath } from "./helpers.js";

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

  it("gives a different digest to every distinct article list among one-character edits", () => {
    const replacements = ["あ", "A", "1", "、", "第", "条"];
    const edited = Array.from(original).flatMap((__, index) =>
      replacements.map((char) => original.slice(0, index) + char + original.slice(index + 1)),
    );
    const texts = [original, ...edited];
    const articleLists = new Set(texts.map((text) => JSON.stringify(splitArticles(text))));
    const digests = new Set(texts.map(sourceDigest));
    assert.equal(digests.size, articleLists.size);
  });

  it("keeps all 53 bits, so a pair that collided in 42 bits now differs", () => {
    const pair = ["第1条 上限額は364685円とする。", "第1条 上限額は1567154円とする。"];
    assert.equal(compareSource(sourceDigest(pair[0]), pair[1]), "changed");
    assert.equal(sourceDigest(pair[0]), "articles-cyrb53-v2:11ccde0d32cf21");
  });
});

describe("compareSource against digests already saved", () => {
  it("still notices an edit against a digest saved by an earlier release", () => {
    const saved = "articles-cyrb53-v2:b6d36e045fbf0";
    const text = readFileSync(examplePath("出張規程.txt"), "utf8");
    assert.equal(compareSource(saved, text), "unchanged");
    assert.equal(compareSource(saved, text.replace("事前に", "事後に")), "changed");
  });

  it("keeps the digests of item-numbered texts as they were before items were read", () => {
    const saved = [
      ["1. 申請する。\n(1) 承認する。\n① 届け出る。", "articles-cyrb53-v2:b87e2c21a01af"],
      ["第1条 出張する。\n1. 申請する。", "articles-cyrb53-v2:110fb2c67ef15b"],
      ["手順\n１．準備する。\n（２）片付ける。", "articles-cyrb53-v2:1b730b0143d952"],
    ];
    saved.forEach(([text, digest]) => assert.equal(compareSource(digest, text), "unchanged"));
  });
});
