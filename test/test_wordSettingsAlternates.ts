import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasCompatibilityRule, hasSettingsAlternate } from "../src/core/wordSettingsAlternates.js";
import { readWordTree } from "../src/node/wordParts.js";
import { MAIN } from "./wordFiles.js";

const MC = "http://schemas.openxmlformats.org/markup-compatibility/2006";
const inPart = async (inside: string): Promise<boolean> =>
  hasSettingsAlternate(
    await readWordTree(`<w:styles xmlns:w="${MAIN}" xmlns:mc="${MC}">${inside}</w:styles>`),
  );

describe("hasSettingsAlternate", () => {
  it("finds alternate content and its branches anywhere in the part", async () => {
    const shapes = [
      "<mc:AlternateContent><mc:Fallback/></mc:AlternateContent>",
      "<w:style><w:pPr><mc:Choice/></w:pPr></w:style>",
      "<mc:Fallback/>",
      "<mc:AlternateContent/>",
    ];
    const found = await Promise.all(shapes.map(inPart));
    assert.deepEqual(
      found,
      shapes.map(() => true),
    );
    const asRoot = await readWordTree(`<mc:Choice xmlns:mc="${MC}"/>`);
    assert.equal(hasSettingsAlternate(asRoot), true);
  });

  it("finds a compatibility rule other than Ignorable on any element", async () => {
    const rooted = async (rules: string): Promise<boolean> =>
      hasSettingsAlternate(
        await readWordTree(
          `<w:styles xmlns:w="${MAIN}" xmlns:mc="${MC}" xmlns:x="urn:future" ${rules}>` +
            '<x:wrap><w:style w:styleId="S"/></x:wrap></w:styles>',
        ),
      );
    assert.equal(await rooted('mc:Ignorable="x" mc:ProcessContent="x:wrap"'), true);
    assert.equal(await rooted('mc:Ignorable="x" mc:MustUnderstand="x"'), true);
    assert.equal(await rooted('mc:Ignorable="x"'), false);
    assert.equal(await inPart('<w:style mc:PreserveElements="x:a"/>'), true);
  });

  it("leaves styles without it alone, whatever prefix the part uses", async () => {
    assert.equal(await inPart('<w:style w:styleId="X"><w:name w:val="X"/></w:style>'), false);
    const prefixed = await readWordTree(`<mc:styles xmlns:mc="${MAIN}"><mc:style/></mc:styles>`);
    assert.equal(hasSettingsAlternate(prefixed), false);
  });
});

const story = async (inside: string, rules = 'mc:Ignorable="x"'): Promise<boolean> =>
  hasCompatibilityRule(
    await readWordTree(
      `<w:document xmlns:w="${MAIN}" xmlns:mc="${MC}" xmlns:x="urn:future" ${rules}><w:body>${inside}</w:body></w:document>`,
    ),
  );

describe("hasCompatibilityRule", () => {
  it("finds any compatibility rule but Ignorable, on any element", async () => {
    assert.equal(await story("<w:p/>", 'mc:Ignorable="x" mc:ProcessContent="x:wrap"'), true);
    assert.equal(await story('<w:p><w:pPr mc:ProcessContent="x:wrap"/></w:p>'), true);
    assert.equal(await story('<w:p mc:MustUnderstand="x"/>'), true);
  });

  it("leaves Ignorable and alternate content to the checks that compare them", async () => {
    assert.equal(await story("<w:p/>"), false);
    const alternate =
      '<mc:AlternateContent><mc:Choice Requires="x"/><mc:Fallback/></mc:AlternateContent>';
    assert.equal(await story(`<w:p><w:r>${alternate}</w:r></w:p>`), false);
  });
});
