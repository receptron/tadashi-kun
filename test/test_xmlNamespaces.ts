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
      `<a xmlns:z="${long}`,
    ].forEach((xml) => assert.equal(hasLongNamespace(xml), true, xml.slice(0, 30)));
  });

  it("passes declarations up to the limit, and text that only looks like one", () => {
    [
      "",
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>',
      `<a xmlns:z="${uri(MAX_NAMESPACE_CHARS)}"/>`,
      `<a>xmlns ${uri(MAX_NAMESPACE_CHARS + 1)}</a>`,
      `<a z:b="${uri(MAX_NAMESPACE_CHARS + 1)}"/>`,
    ].forEach((xml) => assert.equal(hasLongNamespace(xml), false, xml.slice(0, 30)));
  });
});
