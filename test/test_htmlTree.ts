import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasFormValues } from "../src/core/htmlForms.js";
import { htmlToText } from "../src/core/htmlText.js";
import { MAX_NESTING_DEPTH, NESTING_MESSAGE } from "../src/core/htmlTree.js";
import { createRandom, seedFromEnv } from "./helpers.js";
import { pageWithEveryEnd, pageWithOmittedEnds, randomPage } from "./htmlPages.js";

const PAGES = 300;

describe("htmlToText builds the page as a browser does", () => {
  const seed = seedFromEnv();
  it(`reads the same text whether or not optional end tags are written (seed ${seed})`, () => {
    const random = createRandom(seed);
    Array.from({ length: PAGES }).forEach(() => {
      const page = randomPage(random);
      const omitted = pageWithOmittedEnds(page);
      assert.equal(
        htmlToText(omitted),
        htmlToText(pageWithEveryEnd(page)),
        `seed ${seed}: ${omitted}`,
      );
    });
  });

  it("ends a hidden cell at the next cell, even with a paragraph left open in it", () => {
    assert.equal(htmlToText("<table><tr><td hidden><p>x<td>y</table>"), "y");
  });

  it("moves an element written between rows out in front of the table", () => {
    const html = "<table><tr><td>a</td></tr><div>b</div><tr><td>c</td></tr></table>";
    assert.equal(htmlToText(html), "b\na\nc");
  });

  it("keeps a cell tag inside svg as part of the drawing", () => {
    const html =
      "<table><tr><td hidden><svg><metadata><th>z</th></svg></td><td>v</td></tr></table>";
    assert.equal(htmlToText(html), "v");
  });

  it("drops a start tag left unfinished at the end, and still closes what is open", () => {
    assert.equal(htmlToText('10<sup>2<span title="'), "10^(2)");
  });

  it("reads text the head cannot hold as body text, and nothing of the title", () => {
    assert.equal(htmlToText("<title>T</title>本文"), "本文");
    assert.equal(htmlToText("<head><meta charset=utf-8>x</head>"), "x");
  });
});

describe("walkHtml nesting limit", () => {
  const nested = (depth: number): string => `${"<div>".repeat(depth)}x`;

  it("reads a page nested up to the limit", () => {
    // html and body are two levels above the first div.
    assert.equal(htmlToText(nested(MAX_NESTING_DEPTH - 2)), "x");
  });

  it("refuses a page nested deeper, for the text and the form check alike", () => {
    assert.throws(() => htmlToText(nested(MAX_NESTING_DEPTH)), { message: NESTING_MESSAGE });
    assert.throws(() => hasFormValues(nested(MAX_NESTING_DEPTH)), { message: NESTING_MESSAGE });
  });
});

describe("hasFormValues on the built page", () => {
  it("still finds a value kept inside a template", () => {
    assert.equal(hasFormValues('<template><input value="v"></template>'), true);
  });

  it("finds a value the browser moved out of a table", () => {
    assert.equal(hasFormValues('<table><tr><td>a</td></tr><input value="v"></table>'), true);
  });
});
