import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasFormValues } from "../src/core/htmlForms.js";
import { htmlToText } from "../src/core/htmlText.js";
import { MAX_NESTING_DEPTH, NESTING_MESSAGE, walkHtml } from "../src/core/htmlTree.js";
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

describe("htmlToText on what the browser treats specially", () => {
  it("keeps svg and math elements apart from the HTML elements of the same name", () => {
    const html = "<table><tr><td>A<svg><text><td>x</td></text></svg><p>B</p></td></tr></table>";
    // One HTML cell, so no column separator, whatever the drawing holds.
    assert.doesNotMatch(htmlToText(html), /\|/);
    const drawing =
      "<title>T</title><desc>D</desc><metadata>M</metadata><script>S</script><style>C</style>";
    assert.equal(htmlToText(`<svg>${drawing}<text>x</text></svg>`), "x");
    assert.equal(htmlToText("<p>A<svg:desc>B</svg:desc>C</p>"), "ABC");
  });

  it("counts text in a visible nested cell for the cell around it", () => {
    const nested = "<table><tr><td><table><tr><td>A</td></tr></table><p>B</p></td></tr></table>";
    assert.equal(htmlToText(nested), "A\nB");
    assert.equal(htmlToText(nested, { lineBreak: "space" }), "A\nB");
    const blankLast =
      "<table><tr><td><table><tr><td>A</td><td></td></tr></table><p>B</p></td></tr></table>";
    assert.equal(htmlToText(blankLast), "A |\nB");
  });

  it("reads nothing kept in the head", () => {
    assert.equal(htmlToText("<head><noframes>X</noframes></head><body>Y</body>"), "Y");
  });

  it("lets a cell inside hidden or inert content leave the cell around it alone", () => {
    const plain = "<table><tr><td>A<p>B</p></td></tr></table>";
    const inner = "<table><tr><td></td></tr></table>";
    [`<template>${inner}</template>`, `<div hidden>${inner}</div>`].forEach((inert) =>
      assert.equal(htmlToText(plain.replace("A", `A${inert}`)), htmlToText(plain), inert),
    );
  });

  it("reads line breaks as a browser keeps them", () => {
    assert.equal(htmlToText("<p>A<textarea>\nB</textarea>C</p>"), "ABC");
    assert.equal(htmlToText("<pre>A\rB</pre>"), "A\nB");
  });
});

describe("walkHtml", () => {
  it("keeps the prefix of a qualified attribute", () => {
    const seen: Record<string, string>[] = [];
    walkHtml('<svg xmlns="http://www.w3.org/2000/svg" href="a" xlink:href="b"></svg>', {
      onOpen: (name, attributes) => (name === "svg:svg" ? seen.push(attributes) : undefined),
      onClose: () => undefined,
      onText: () => undefined,
    });
    assert.deepEqual(seen, [{ xmlns: "http://www.w3.org/2000/svg", href: "a", "xlink:href": "b" }]);
  });
});

describe("walkHtml nesting limit", () => {
  const nested = (divs: number): string => `${"<div>".repeat(divs)}x`;
  // html and body are the first two levels.
  const deepest = MAX_NESTING_DEPTH - 1;

  it("reads a page nested up to the limit, for the text and the form check alike", () => {
    assert.equal(htmlToText(nested(deepest)), "x");
    assert.equal(hasFormValues(nested(deepest)), false);
  });

  it("refuses a page nested one level deeper", () => {
    assert.throws(() => htmlToText(nested(deepest + 1)), { message: NESTING_MESSAGE });
    assert.throws(() => hasFormValues(nested(deepest + 1)), { message: NESTING_MESSAGE });
  });
});

describe("hasFormValues on the built page", () => {
  it("still finds a value kept inside a template", () => {
    assert.equal(hasFormValues('<template><input value="v"></template>'), true);
  });

  it("finds a value a reader with scripts off would see in noscript", () => {
    assert.equal(hasFormValues('<noscript><input value="100"></noscript>ok'), true);
    assert.equal(hasFormValues("<noscript><select><option>a</select></noscript>"), true);
    assert.equal(htmlToText('<noscript><input value="100"></noscript>ok'), "ok");
    // With scripts off the input becomes text of the unclosed textarea; with them on it is a control.
    const onlyWithScripts = '<body><noscript><textarea></noscript><input value="v">';
    assert.equal(hasFormValues(onlyWithScripts), true);
    // The text is read as a browser with scripts on shows it.
    assert.equal(htmlToText("<body><noscript><textarea></noscript>Y"), "Y");
  });

  it("does not take an svg or math element named input for a form control", () => {
    assert.equal(hasFormValues('<svg><text><input value="v"/></text></svg>'), false);
    assert.equal(hasFormValues('<math><input value="v"/></math>'), false);
    const foreignObject = '<svg><foreignObject><input value="v"></foreignObject></svg>';
    assert.equal(hasFormValues(foreignObject), true);
  });
});
