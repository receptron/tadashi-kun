import { parseFromString } from "mammoth/lib/xml/xmldom.js";
import { readString } from "mammoth/lib/xml/reader.js";
import {
  type AttributeCount,
  losesAttribute,
  MAMMOTH_NAMESPACES,
} from "../core/wordAttributeTwins.js";
import { isRecord } from "../core/wordXmlTree.js";

const ELEMENT_NODE = 1;

// mammoth walks attributes and children by index, so this does too.
const indexed = (list: unknown): unknown[] =>
  isRecord(list) && typeof list.length === "number"
    ? Array.from({ length: list.length }, (_, index) => list[index])
    : [];

const parsedChildren = (node: Record<string, unknown>): unknown[] =>
  indexed(node.childNodes).filter((child) => isRecord(child) && child.nodeType === ELEMENT_NODE);

const keptChildren = (element: unknown): unknown[] =>
  isRecord(element) && Array.isArray(element.children)
    ? element.children.filter((child) => isRecord(child) && child.type === "element")
    : [];

const keptCount = (element: unknown): number =>
  isRecord(element) && isRecord(element.attributes) ? Object.keys(element.attributes).length : -1;

// mammoth's reader keeps elements in the parser's order, so the two trees are walked together; an
// element it has no counterpart for counts as losing everything.
const attributeCounts = (parsed: unknown, kept: unknown): AttributeCount[] => {
  if (!isRecord(parsed)) return [];
  const own = { parsed: indexed(parsed.attributes).length, kept: keptCount(kept) };
  const children = keptChildren(kept);
  return [
    own,
    ...parsedChildren(parsed).flatMap((child, index) => attributeCounts(child, children[index])),
  ];
};

// The parser mammoth uses, against what its reader keeps of the same text.
export const partHasAttributeTwins = async (xml: string): Promise<boolean> => {
  const text = xml.replace(/^\uFEFF/, "");
  const document = parseFromString(text);
  const kept = await readString(text, MAMMOTH_NAMESPACES);
  return isRecord(document) && losesAttribute(attributeCounts(document.documentElement, kept));
};
