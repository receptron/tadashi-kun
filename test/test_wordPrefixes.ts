import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readDocument } from "../src/node/readDocument.js";
import { readWordTree } from "../src/node/wordParts.js";
import {
  HIDDEN_STYLE_MESSAGE,
  HIDDEN_TEXT_MESSAGE,
  hasHiddenText,
} from "../src/core/wordHidden.js";
import { hasStyledScript, STYLED_SCRIPT_MESSAGE } from "../src/core/wordStyles.js";
import { inFolder, MAIN, refusesWith, wordWith } from "./wordFiles.js";

const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const OTHER = "urn:example:not-word";

// The same markup under Word's namespace bound to w:, to another prefix, or as the default for
// element names; an unprefixed attribute has no namespace in XML, so attributes keep a prefix.
const spellings = (inner: string): string[] => [
  `<w:root xmlns:w="${MAIN}">${inner}</w:root>`,
  `<x:root xmlns:x="${MAIN}">${inner.replace(/\bw:/g, "x:")}</x:root>`,
  `<root xmlns="${MAIN}" xmlns:w="${MAIN}">${inner.replace(/<(\/?)w:/g, "<$1")}</root>`,
  `<s:root xmlns:s="${STRICT}">${inner.replace(/\bw:/g, "s:")}</s:root>`,
];
const allRead = async (inner: string, check: (part: unknown) => boolean): Promise<boolean[]> =>
  Promise.all(spellings(inner).map(async (xml) => check(await readWordTree(xml))));
const foreign = async (inner: string, check: (part: unknown) => boolean): Promise<boolean> =>
  check(await readWordTree(`<w:root xmlns:w="${OTHER}">${inner}</w:root>`));

describe("hasHiddenText", () => {
  it("finds vanish marks that are on, under any prefix bound to Word's namespace", async () => {
    const on = [
      "<w:vanish/>",
      '<w:vanish w:val="true"/>',
      "<w:specVanish/>",
      '<w:vanish w:val="1"/>',
    ];
    const found = await Promise.all(on.map((inner) => allRead(inner, hasHiddenText)));
    found.forEach((each, index) => assert.deepEqual(each, [true, true, true, true], on[index]));
  });

  it("ignores vanish marks turned off, other elements, and the name in another namespace", async () => {
    const off = ['<w:vanish w:val="0"/>', '<w:vanish w:val="false"/>', "<w:vanish w:val='off'/>"];
    const found = await Promise.all([...off, "<w:b/>", ""].map((x) => allRead(x, hasHiddenText)));
    found.forEach((each) => assert.deepEqual(each, [false, false, false, false]));
    assert.equal(await foreign("<w:vanish/>", hasHiddenText), false);
  });
});

describe("hasStyledScript", () => {
  it("finds superscript or subscript under any prefix bound to Word's namespace", async () => {
    const set = ['<w:vertAlign w:val="superscript"/>', "<w:vertAlign w:val='subscript'/>"];
    const found = await Promise.all(set.map((inner) => allRead(inner, hasStyledScript)));
    found.forEach((each) => assert.deepEqual(each, [true, true, true, true]));
  });

  it("ignores the baseline, other elements, and the name in another namespace", async () => {
    const none = ['<w:vertAlign w:val="baseline"/>', "<w:b/>", ""];
    const found = await Promise.all(none.map((inner) => allRead(inner, hasStyledScript)));
    found.forEach((each) => assert.deepEqual(each, [false, false, false, false]));
    assert.equal(await foreign('<w:vertAlign w:val="superscript"/>', hasStyledScript), false);
    const foreignElement = `<w:root xmlns:w="${MAIN}" xmlns:o="${OTHER}"><o:vertAlign w:val="superscript"/></w:root>`;
    assert.equal(hasStyledScript(await readWordTree(foreignElement)), false);
    assert.match(STYLED_SCRIPT_MESSAGE, /スタイル.*直接/);
  });
});

describe("readDocument with Word's names under another prefix", () => {
  const hiddenRun = `<w:p xmlns:x="${MAIN}"><x:r><x:rPr><x:vanish/></x:rPr><x:t>隠した</x:t></x:r></w:p>`;
  const styles = (rPr: string) =>
    `<x:styles xmlns:x="${MAIN}"><x:docDefaults><x:rPrDefault><x:rPr>${rPr}</x:rPr></x:rPrDefault></x:docDefaults></x:styles>`;
  const shown = "<w:p><w:r><w:t>見える</w:t></w:r></w:p>";

  it("refuses hidden text in the body and hidden or raised text in the styles", () =>
    inFolder(async (folder) => {
      await assert.rejects(
        readDocument(await wordWith(folder, shown + hiddenRun)),
        refusesWith(HIDDEN_TEXT_MESSAGE),
      );
      const hiddenStyle = { "word/styles.xml": styles("<x:vanish/>") };
      await assert.rejects(
        readDocument(await wordWith(folder, shown, hiddenStyle)),
        refusesWith(HIDDEN_STYLE_MESSAGE),
      );
      const raised = { "word/styles.xml": styles('<x:vertAlign x:val="superscript"/>') };
      await assert.rejects(
        readDocument(await wordWith(folder, shown, raised)),
        refusesWith(STYLED_SCRIPT_MESSAGE),
      );
    }));
});
