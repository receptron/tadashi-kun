import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sentences } from "../src/core/sentences.js";

describe("sentences", () => {
  it("adds 。 between parts, but never doubles one", () => {
    assert.equal(sentences("止まりました", "もう一度"), "止まりました。もう一度");
    assert.equal(sentences("止まりました。", "もう一度"), "止まりました。もう一度");
    assert.equal(sentences("止まりました ", " もう一度"), "止まりました。もう一度");
  });

  it("skips empty parts and leaves the last part's ending alone", () => {
    assert.equal(sentences("", "もう一度"), "もう一度");
    assert.equal(sentences("止まりました", ""), "止まりました");
    assert.equal(sentences("a", "b。"), "a。b。");
    assert.equal(sentences(), "");
  });
});
