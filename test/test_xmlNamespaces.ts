import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasLongNamespace, MAX_NAMESPACE_CHARS } from "../src/core/xmlNamespaces.js";

const uri = (length: number): string => "u".repeat(length);

describe("hasLongNamespace", () => {
  it("finds a declaration longer than the limit, however it is written", () => {
    const long = uri(MAX_NAMESPACE_CHARS + 1);
    [
      `<a xmlns="${long}"/>`,
      `<a xmlns:z="${long}"/>`,
      `<a xmlns:z='${long}'/>`,
      `<a xmlns:z = "${long}"/>`,
      `<a xmlns:w="http://short" xmlns:z="${long}"/>`,
      `<a b="1" xmlns:z="${long}" c="2"/>`,
      `<!-- x --><a/><a xmlns:z="${long}">`,
      `<z:r a\uFEFFb="1" xmlns:z="${long}"/>`,
      `<z:r\uFEFF xmlns:z="${long}"/>`,
      `<a\txmlns:z="${long}"/>`,
      `<a xmlns:z\t=\t"${long}"/>`,
      `<a\r\nxmlns:z\n=\r"${long}"/>`,
    ].forEach((xml) => assert.equal(hasLongNamespace(xml), true, xml.slice(0, 30)));
  });

  it("does not swallow a real declaration after text that looks like one", () => {
    const xml = `<w:t>xmlns="</w:t><w:p xmlns:z="${uri(600)}"/>`;
    assert.equal(hasLongNamespace(xml), true);
  });

  it("keeps the limit at 512 characters", () => {
    assert.equal(MAX_NAMESPACE_CHARS, 512);
  });

  it("stays linear on text and tags built to make it search again", () => {
    const shapes = ['"xmlns:'.repeat(40_000), `<a b="${"<c".repeat(40_000)}`, "<a".repeat(40_000)];
    shapes.forEach((xml) => assert.equal(hasLongNamespace(xml), false));
  });

  it("passes declarations up to the limit, and text that only looks like one", () => {
    [
      "",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>',
      `<a xmlns:z="${uri(MAX_NAMESPACE_CHARS)}"/>`,
      `<a>xmlns ${uri(MAX_NAMESPACE_CHARS + 1)}</a>`,
      `<a z:b="${uri(MAX_NAMESPACE_CHARS + 1)}"/>`,
      // Text, comments and other attributes' values that only look like a declaration.
      `<w:t>xmlns="</w:t>${"<w:r><w:t>abc</w:t></w:r>".repeat(200)}`,
      `<!-- > <a xmlns="${uri(MAX_NAMESPACE_CHARS + 1)}"> -->`,
      `<a title='xmlns="${uri(MAX_NAMESPACE_CHARS + 1)}"'/>`,
    ].forEach((xml) => assert.equal(hasLongNamespace(xml), false, xml.slice(0, 30)));
  });
});
