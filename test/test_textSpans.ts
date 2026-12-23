import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mergedSpans, replaceSpans, type TextSpan } from "../src/core/textSpans.js";

const span = (start: number, end: number): TextSpan => ({ start, end });

describe("mergedSpans", () => {
  const cases: [string, TextSpan[], TextSpan[]][] = [
    ["nothing", [], []],
    ["one span", [span(2, 5)], [span(2, 5)]],
    ["spans out of order", [span(6, 8), span(0, 2)], [span(0, 2), span(6, 8)]],
    ["spans that overlap", [span(0, 4), span(3, 7)], [span(0, 7)]],
    ["a span inside another", [span(0, 9), span(2, 4)], [span(0, 9)]],
    ["the same span twice", [span(1, 3), span(1, 3)], [span(1, 3)]],
    ["spans that only touch", [span(0, 3), span(3, 5)], [span(0, 3), span(3, 5)]],
    ["a chain of overlaps", [span(4, 8), span(0, 3), span(2, 5)], [span(0, 8)]],
    ["empty spans", [span(2, 2), span(5, 4)], []],
  ];
  cases.forEach(([name, spans, expected]) => {
    it(`handles ${name}`, () => assert.deepEqual(mergedSpans(spans), expected));
  });

  it("does not change the spans it was given", () => {
    const spans = [span(3, 5), span(0, 4)];
    mergedSpans(spans);
    assert.deepEqual(spans, [span(3, 5), span(0, 4)]);
  });
});

// Copying the merged list at every step takes seconds at this size; a linear merge, a moment.
const MANY_SPANS = 200000;
const MANY_SPANS_BUDGET_MS = 3000;

describe("mergedSpans on many spans", () => {
  it("merges in linear time", () => {
    const spans = Array.from({ length: MANY_SPANS }, (_, at) => span(at * 2, at * 2 + 2));
    const started = performance.now();
    assert.equal(mergedSpans(spans).length, MANY_SPANS);
    assert.ok(performance.now() - started < MANY_SPANS_BUDGET_MS);
  });
});

describe("replaceSpans", () => {
  const cases: [string, string, TextSpan[], string][] = [
    ["no span", "abc", [], "abc"],
    ["the whole text", "abc", [span(0, 3)], "#"],
    ["the start and the end", "abcdef", [span(0, 1), span(5, 6)], "#bcde#"],
    ["two touching spans", "abcdef", [span(1, 3), span(3, 4)], "a##ef"],
    ["an empty text", "", [], ""],
  ];
  cases.forEach(([name, text, spans, expected]) => {
    it(`replaces ${name}`, () => assert.equal(replaceSpans(text, spans, "#"), expected));
  });
});
