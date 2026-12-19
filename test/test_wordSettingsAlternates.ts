import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasSettingsAlternate } from "../src/core/wordSettingsAlternates.js";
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
