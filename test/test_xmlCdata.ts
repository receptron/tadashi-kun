import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasCdataSection } from "../src/core/xmlCdata.js";

describe("hasCdataSection", () => {
  it("finds a CDATA section wherever it sits in the elements", () => {
    [
      "<a><![CDATA[x]]></a>",
      "<![CDATA[]]>",
      "<a><!-- note --><b><![CDATA[x]]></b></a>",
      '<?xml version="1.0"?><a><![CDATA[x]]></a>',
      "<a><!----><![CDATA[x]]></a>",
    ].forEach((xml) => assert.equal(hasCdataSection(xml), true, xml));
  });

  it("leaves the same letters alone inside a comment or a processing instruction", () => {
    [
      "",
      "<a>plain</a>",
      "<a><!-- <![CDATA[ --></a>",
      "<?note <![CDATA[ ?><a/>",
      "<a>&lt;![CDATA[x]]&gt;</a>",
      "<a><!-- unclosed <![CDATA[",
    ].forEach((xml) => assert.equal(hasCdataSection(xml), false, xml));
  });

  it("stays linear on many comments", () => {
    const xml = `${"<!-- x -->".repeat(200_000)}<![CDATA[x]]>`;
    assert.equal(hasCdataSection(xml), true);
  });
});
