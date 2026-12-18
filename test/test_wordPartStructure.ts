import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { partStructureDigest } from "../src/core/wordPartStructure.js";
import { readWordTree } from "../src/node/wordParts.js";
import { MAIN, WORD_2010 } from "./wordFiles.js";

const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const part = (body: string): string =>
  `<w:document xmlns:w="${MAIN}" xmlns:w14="${WORD_2010}" xmlns:r="${RELATIONSHIPS}"><w:body>${body}</w:body></w:document>`;
const digestOf = async (body: string): Promise<string> =>
  partStructureDigest(await readWordTree(part(body)));
const BASE = '<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:t>甲</w:t></w:r></w:p><w:p/>';

describe("partStructureDigest", () => {
  it("ignores copy identifiers and the empty marks Word rewrites on a save", async () => {
    const resaved = [
      '<w:p w:rsidR="00A1" w14:paraId="1A2B" w14:textId="3C4D"><w:pPr><w:jc w:val="left"/></w:pPr><w:r w:rsidRPr="00B2"><w:t>甲</w:t></w:r></w:p><w:p/>',
      '<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:proofErr w:type="spellStart"/><w:r><w:lastRenderedPageBreak/><w:t>甲</w:t></w:r></w:p><w:bookmarkStart w:id="0" w:name="_GoBack"/><w:bookmarkEnd w:id="0"/><w:p/>',
    ];
    const digests = await Promise.all([BASE, BASE, ...resaved].map(digestOf));
    assert.equal(new Set(digests).size, 1);
  });

  it("changes with any other element, attribute, text or nesting", async () => {
    const edited = [
      '<w:p/><w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:t>甲</w:t></w:r></w:p>',
      '<w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:t>甲</w:t></w:r></w:p><w:p/>',
      '<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:t>乙</w:t></w:r></w:p><w:p/>',
      '<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:t>甲</w:t></w:r><w:p/></w:p>',
      '<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:t>甲</w:t></w:r></w:p><w:p/><w:p/>',
      '<w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:t>甲</w:t></w:r></w:p><w:tbl/>',
    ];
    const digests = await Promise.all([BASE, ...edited].map(digestOf));
    assert.equal(new Set(digests).size, edited.length + 1);
  });

  it("keeps an element inside a skipped mark out without losing what follows", async () => {
    const [plain, wrapped] = await Promise.all(
      [BASE, `<w:proofErr><w:p/></w:proofErr>${BASE}`].map(digestOf),
    );
    assert.equal(plain, wrapped);
    assert.notEqual(await digestOf(`<w:proofErr/>${BASE}<w:p/>`), plain);
  });
});
