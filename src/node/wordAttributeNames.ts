import { parseFromString } from "mammoth/lib/xml/xmldom.js";
import { hasAttributeTwins } from "../core/wordAttributeTwins.js";
import { isRecord, type XmlName } from "../core/wordXmlTree.js";

const ELEMENT_NODE = 1;

// mammoth walks attributes and children by index, so this does too.
const indexed = (list: unknown): unknown[] =>
  isRecord(list) && typeof list.length === "number"
    ? Array.from({ length: list.length }, (_, index) => list[index])
    : [];

const attributeName = (attribute: unknown): XmlName[] =>
  isRecord(attribute) && typeof attribute.localName === "string"
    ? [
        {
          namespace: typeof attribute.namespaceURI === "string" ? attribute.namespaceURI : "",
          local: attribute.localName,
        },
      ]
    : [];

const elementAttributes = (node: unknown): XmlName[][] => {
  if (!isRecord(node) || node.nodeType !== ELEMENT_NODE) return [];
  const own = indexed(node.attributes).flatMap(attributeName);
  return [own, ...indexed(node.childNodes).flatMap(elementAttributes)];
};

// The parser mammoth uses, read before its reader keeps one of two attributes it names alike.
export const partHasAttributeTwins = (xml: string): boolean => {
  const document = parseFromString(xml.replace(/^\uFEFF/, ""));
  return isRecord(document) && hasAttributeTwins(elementAttributes(document.documentElement));
};
