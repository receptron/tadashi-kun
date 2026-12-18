import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DUPLICATE_PROPERTIES_MESSAGE,
  hasDuplicateProperties,
} from "../src/core/wordProperties.js";
import { readDocumentText } from "../src/node/readDocument.js";
import { inFolder, paragraphWith, refusesWith, wordWith } from "./wordFiles.js";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const STRICT = "http://purl.oclc.org/ooxml/wordprocessingml/main";
const element = (local: string, children: unknown[] = [], namespace = W) => ({
  type: "element",
  name: `{${namespace}}${local}`,
  attributes: {},
  children,
});
const body = (...children: unknown[]) => element("document", [element("body", children)]);

describe("hasDuplicateProperties", () => {
  it("finds the same properties element twice under one parent", () => {
    const cell = element("tc", [element("tcPr"), element("tcPr", [element("gridSpan")])]);
    const run = element("r", [element("rPr"), element("rPr", [element("vanish")])]);
    const paragraph = element("p", [element("pPr"), element("pPr")]);
    [cell, run, paragraph].forEach((part) =>
      assert.equal(hasDuplicateProperties(body(part)), true),
    );
  });

  it("lets different kinds sit side by side, and the same kind under different parents", () => {
    const style = element("style", [element("pPr"), element("rPr"), element("tblPr")]);
    const cells = element("tr", [
      element("tc", [element("tcPr")]),
      element("tc", [element("tcPr")]),
    ]);
    const paragraphMark = element("p", [element("pPr", [element("rPr")])]);
    [style, cells, paragraphMark].forEach((part) =>
      assert.equal(hasDuplicateProperties(body(part)), false),
    );
  });

  it("ignores the old form kept as tracked history", () => {
    const paragraph = element("p", [
      element("pPr", [element("pPrChange", [element("pPr", [element("rPr"), element("rPr")])])]),
    ]);
    const cell = element("tc", [
      element("tcPr"),
      element("tcPrChange", [element("tcPr"), element("tcPr")]),
    ]);
    [paragraph, cell].forEach((part) => assert.equal(hasDuplicateProperties(body(part)), false));
  });

  it("reads names by namespace, in the transitional and the strict form", () => {
    const foreign = element("tc", [
      element("tcPr"),
      element("tcPr", [], "urn:other"),
      element("tcPr", [], "urn:other"),
    ]);
    assert.equal(hasDuplicateProperties(body(foreign)), false);
    const strict = element("tc", [element("tcPr", [], STRICT), element("tcPr", [], STRICT)]);
    assert.equal(hasDuplicateProperties(body(strict)), true);
  });
});

describe("readDocumentText on repeated properties", () => {
  it("refuses a second tcPr, rPr or pPr that mammoth would drop", async () => {
    const bodies = [
      "<w:tbl><w:tr>" +
        '<w:tc><w:tcPr/><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>' +
        "<w:p><w:r><w:t>出張</w:t></w:r></w:p></w:tc>" +
        "<w:tc><w:p><w:r><w:t>許可</w:t></w:r></w:p></w:tc>" +
        "</w:tr></w:tbl>",
      "<w:p><w:r><w:rPr/><w:rPr><w:vanish/></w:rPr><w:t>出張を許可する</w:t></w:r></w:p>",
      "<w:p><w:pPr/><w:pPr/><w:r><w:t>出張を許可する</w:t></w:r></w:p>",
    ];
    await inFolder(async (folder) => {
      const files = await Promise.all(bodies.map((body_) => wordWith(folder, body_)));
      await Promise.all(
        files.map((file) =>
          assert.rejects(readDocumentText(file), refusesWith(DUPLICATE_PROPERTIES_MESSAGE)),
        ),
      );
    });
  });

  it("still reads a file whose only repeat is the tracked-history form", async () => {
    const history =
      '<w:p><w:pPr><w:pPrChange w:id="1" w:author="a"><w:pPr/></w:pPrChange></w:pPr>' +
      "<w:r><w:t>出張を許可する</w:t></w:r></w:p>";
    await inFolder(async (folder) => {
      const file = await wordWith(folder, history + paragraphWith(""));
      assert.match(await readDocumentText(file), /出張を許可する/);
    });
  });
});
