import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasHiddenText } from "../src/core/wordHidden.js";
import { hasStyledScript } from "../src/core/wordStyles.js";
import { readWordTree } from "../src/node/wordParts.js";
import { MAIN } from "./wordFiles.js";

const OTHER = "urn:example:not-word";
const part = (inner: string): Promise<unknown> =>
  readWordTree(`<w:root xmlns:w="${MAIN}" xmlns:o="${OTHER}"><w:rPr>${inner}</w:rPr></w:root>`);
const both = (first: string, second: string): string[] => [first + second, second + first];
const each = (xmls: string[], check: (tree: unknown) => boolean): Promise<boolean[]> =>
  Promise.all(xmls.map(async (xml) => check(await part(xml))));

describe("marks given twice as sibling elements", () => {
  it("refuses a superscript beside a baseline, in either order", async () => {
    const xmls = both('<w:vertAlign w:val="baseline"/>', '<w:vertAlign w:val="superscript"/>');
    assert.deepEqual(await each(xmls, hasStyledScript), [true, true]);
  });

  it("refuses hidden text beside a mark that shows it, in either order", async () => {
    assert.deepEqual(await each(both('<w:vanish w:val="0"/>', "<w:vanish/>"), hasHiddenText), [
      true,
      true,
    ]);
    const special = both('<w:specVanish w:val="off"/>', "<w:specVanish/>");
    assert.deepEqual(await each(special, hasHiddenText), [true, true]);
  });

  it("lets siblings through when every one of them is off or on the baseline", async () => {
    const shown = both('<w:vanish w:val="0"/>', '<w:specVanish w:val="false"/>');
    assert.deepEqual(await each(shown, hasHiddenText), [false, false]);
    const flat = both('<w:vertAlign w:val="baseline"/>', '<w:vertAlign w:val="baseline"/>');
    assert.deepEqual(await each(flat, hasStyledScript), [false, false]);
  });
});

describe("hidden-text marks read as XML, not as text", () => {
  it("lets a specVanish turned off through on its own", async () => {
    assert.deepEqual(await each(['<w:specVanish w:val="off"/>'], hasHiddenText), [false]);
  });

  it("reads a quoted > inside another attribute as part of its value", async () => {
    const xmls = ['<w:vanish w:val="0" o:note="a>b"/>', '<w:vanish o:note="a>b" w:val="0"/>'];
    assert.deepEqual(await each(xmls, hasHiddenText), [false, false]);
    assert.deepEqual(await each(['<w:vanish o:note="a>b"/>'], hasHiddenText), [true]);
  });

  it("ignores elements whose name only starts with vanish", async () => {
    const xmls = ["<w:vanishExtra/>", "<w:vanish-extra/>", "<w:specVanishes/>"];
    assert.deepEqual(await each(xmls, hasHiddenText), [false, false, false]);
  });
});
