import { isRecord, xmlName } from "./wordXmlTree.js";

export const PACKAGE_RELATIONSHIPS_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/relationships";
const XMLNS = "http://www.w3.org/2000/xmlns/";

// One relationship exactly as written, before its target is joined to a folder.
export type WrittenLink = {
  type: string | undefined;
  mode: string | undefined;
  target: string | undefined;
};

const LINK_ATTRIBUTES = new Set(["Id", "Type", "Target", "TargetMode"]);
const BLANK = /^\s*$/;

const isElement = (node: unknown, local: string): node is Record<string, unknown> =>
  isRecord(node) &&
  node.type === "element" &&
  typeof node.name === "string" &&
  node.name === `{${PACKAGE_RELATIONSHIPS_NAMESPACE}}${local}`;

const isBlankText = (node: unknown): boolean =>
  isRecord(node) &&
  node.type === "text" &&
  typeof node.value === "string" &&
  BLANK.test(node.value);

const attributesOf = (node: Record<string, unknown>): [string, string][] =>
  isRecord(node.attributes)
    ? Object.entries(node.attributes).flatMap(([key, value]) =>
        typeof value === "string" ? [[key, value]] : [],
      )
    : [];

const isDeclaration = (key: string): boolean => xmlName(key).namespace === XMLNS;

const childrenOf = (node: Record<string, unknown>): unknown[] =>
  Array.isArray(node.children) ? node.children : [];

const plainLink = (node: unknown): node is Record<string, unknown> =>
  isElement(node, "Relationship") &&
  attributesOf(node).every(([key]) => LINK_ATTRIBUTES.has(key) || isDeclaration(key)) &&
  childrenOf(node).every(isBlankText);

const valueOf = (node: Record<string, unknown>, key: string): string | undefined =>
  attributesOf(node).find(([name]) => name === key)?.[1];

// The links of a relationship part written the one way Word and mammoth both read as written:
// a Relationships root holding only Relationship elements with their own four attributes, and no
// compatibility markup or other content that either may process; otherwise nothing is certain.
export const plainRelationships = (tree: unknown): WrittenLink[] | undefined => {
  if (!isElement(tree, "Relationships")) return undefined;
  if (!attributesOf(tree).every(([key]) => isDeclaration(key))) return undefined;
  const children = childrenOf(tree).filter((child) => !isBlankText(child));
  if (!children.every(plainLink)) return undefined;
  return children.filter(plainLink).map((child) => ({
    type: valueOf(child, "Type"),
    mode: valueOf(child, "TargetMode"),
    target: valueOf(child, "Target"),
  }));
};
