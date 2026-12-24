import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { htmlToReading } from "../src/core/htmlText.js";
import {
  articlesReadFrom,
  compareSource,
  hasStaleAnswers,
  sameSource,
  shortDigest,
  sourceDigest,
} from "../src/core/sourceChange.js";
import { examplePath } from "./helpers.js";

const original = "第1条 出張する場合は、事前に申請する。\n第2条 日帰りの出張は、申請を要しない。\n";

// Saved files hold this string; computing it differently would make every saved answer look stale.
const PINNED_DIGEST = "articles-cyrb53-v2:a05532c189bb4;layout-cyrb53-v1:d4d9050db67e2";
const PINNED_PAGE =
  "<p>第1条 申請する。</p><table><tr><td>国内<td colspan=2 align=right><p>許可</p><p>☑</p></table>";
const PINNED_PAGE_DIGEST = "articles-cyrb53-v2:3d1a77b59832f;layout-cyrb53-v1:897ad5b291d7b";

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
    const digests = new Set(texts.map((text) => sourceDigest(text)));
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

  it("keeps the digests of texts whose number runs into the sentence", () => {
    const saved = [
      ["第1条社員は申請する。", "articles-cyrb53-v2:1c7e943ca8839f"],
      ["第1条 社員は申請する。", "articles-cyrb53-v2:1c7e943ca8839f"],
      [
        "第5条（第2項を除く。）に違反した会員は退会処分とする。",
        "articles-cyrb53-v2:de7749f0e0747",
      ],
    ];
    saved.forEach(([text, digest]) => assert.equal(compareSource(digest, text), "unchanged"));
    assert.equal(compareSource(saved[0]?.[1] ?? "", "第2条社員は申請する。"), "changed");
  });
});

describe("compareSource with the layout a document was read in", () => {
  const layout = '<table\n<tr\n<td  \nt"☑"';
  const moved = '<table\n<tr\n<td 2 \nt"☑"';

  it("notices a layout change when the text is the same, and a text change in the same layout", () => {
    const saved = sourceDigest(original, layout);
    assert.equal(compareSource(saved, original, layout), "unchanged");
    assert.equal(compareSource(saved, original, moved), "changed");
    assert.equal(compareSource(saved, original.replace("事前に", "事後に"), layout), "changed");
  });

  it("compares only the text when either side was read without a layout", () => {
    const textOnly = sourceDigest(original);
    assert.equal(compareSource(textOnly, original, layout), "unchanged");
    assert.equal(compareSource(textOnly, original.replace("事前に", "事後に"), layout), "changed");
    assert.equal(compareSource(sourceDigest(original, layout), original), "unchanged");
    assert.equal(compareSource(sourceDigest(original, layout), "第1条 別。"), "changed");
  });

  it("keeps the text part as it was, so earlier digests still compare", () => {
    assert.ok(sourceDigest(original, layout).startsWith(`${sourceDigest(original)};layout-`));
    assert.notEqual(sourceDigest(original, layout), sourceDigest(original, moved));
    assert.equal(sourceDigest(original, layout), sourceDigest(original, layout));
  });

  it("keeps the saved form of a digest", () => {
    assert.equal(sourceDigest("第1条 申請する。", "<p\n>p"), PINNED_DIGEST);
  });

  it("keeps the saved form of a digest read from a page", () => {
    const { text, layout } = htmlToReading(PINNED_PAGE);
    assert.equal(sourceDigest(text, layout), PINNED_PAGE_DIGEST);
  });

  it("keeps no text of the layout in the digest", () => {
    const digest = sourceDigest(original, `${layout}\nt"出張の申請"`);
    assert.doesNotMatch(digest, /出張|申請|table|☑/);
  });

  it("treats an empty layout as a real layout", () => {
    assert.equal(compareSource(sourceDigest(original, ""), original, ""), "unchanged");
    assert.equal(compareSource(sourceDigest(original, ""), original, layout), "changed");
  });

  it("is not the same source when nothing was saved or the saved layout part is foreign", () => {
    const current = sourceDigest(original, layout);
    assert.equal(sameSource(undefined, current), false);
    assert.equal(sameSource(`${sourceDigest(original)};other`, current), false);
    assert.equal(
      compareSource(`other;${current.split(";")[1] ?? ""}`, original, layout),
      "unknown",
    );
  });

  it("calls answers stale when only the layout moved", () => {
    const saved = { sourceDigest: sourceDigest(original, layout), answers: [{}] };
    assert.equal(hasStaleAnswers(saved, original, moved), true);
    assert.equal(hasStaleAnswers(saved, original, layout), false);
    assert.equal(hasStaleAnswers({ ...saved, answers: [] }, original, moved), false);
  });
});

describe("shortDigest", () => {
  it("keeps the values it gave when it walked an array of code points", () => {
    const texts = ["", "第1条", "😀☑", "\ud800", "\udc00\ud800a"];
    assert.deepEqual(texts.map(shortDigest), [
      "bdcb81aee8d83",
      "1b1df3f5cafd36",
      "15a5799f87c7ab",
      "1fb54e0827e5c5",
      "85ec2a725106d",
    ]);
  });
});

describe("articlesReadFrom", () => {
  it("gives the lines of a text unchanged since it was saved", () => {
    assert.deepEqual(articlesReadFrom(sourceDigest(original), original), splitArticles(original));
  });

  it("gives nothing when the text changed, is missing, or was never recorded", () => {
    const changed = original.replace("申請する", "報告する");
    assert.deepEqual(articlesReadFrom(sourceDigest(original), changed), []);
    assert.deepEqual(articlesReadFrom(sourceDigest(original), null), []);
    assert.deepEqual(articlesReadFrom(undefined, original), []);
    assert.deepEqual(articlesReadFrom("other-digest", original), []);
  });

  it("gives nothing when the same text was read in another layout", () => {
    const saved = sourceDigest(original, "layout-a");
    assert.deepEqual(articlesReadFrom(saved, original, "layout-a"), splitArticles(original));
    assert.deepEqual(articlesReadFrom(saved, original, "layout-b"), []);
  });
});
