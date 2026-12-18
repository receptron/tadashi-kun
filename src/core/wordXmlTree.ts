import { DocumentProblem } from "./documentProblem.js";
// A Word part as mammoth's own XML reader gives it, with names left as {namespace}local so the
// checks read exactly the elements, attributes and text that mammoth converts.
export type XmlName = { namespace: string; local: string };

const UNREADABLE_PART_MESSAGE =
  "Word の部品を読めませんでした。Word で開いて、Word 形式のまま保存し直してから使ってください";

// Word's main namespace, in the transitional and the strict form.
export const MAIN_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
]);
export const MARKUP_COMPATIBILITY = "http://schemas.openxmlformats.org/markup-compatibility/2006";

export type XmlVisitor = {
  onOpen: (name: XmlName, attributes: Record<string, string>) => void;
  onClose: () => void;
  onText: (text: string) => void;
};

type XmlElement = { name: string; attributes: Record<string, string>; children: unknown[] };

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isStringRecord = (value: unknown): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every((entry) => typeof entry === "string");

const isXmlElement = (
  node: Record<string, unknown>,
): node is Record<string, unknown> & XmlElement =>
  node.type === "element" &&
  typeof node.name === "string" &&
  isStringRecord(node.attributes) &&
  Array.isArray(node.children);

const CLARK_NAME = /^\{([^}]*)\}(.*)$/s;

export const xmlName = (name: string): XmlName => {
  const match = CLARK_NAME.exec(name);
  return match === null
    ? { namespace: "", local: name }
    : { namespace: match[1] ?? "", local: match[2] ?? "" };
};

export const walkXmlTree = (node: unknown, visitor: XmlVisitor): void => {
  if (!isRecord(node)) throw new DocumentProblem(UNREADABLE_PART_MESSAGE);
  if (node.type === "text" && typeof node.value === "string") return visitor.onText(node.value);
  if (!isXmlElement(node)) throw new DocumentProblem(UNREADABLE_PART_MESSAGE);
  visitor.onOpen(xmlName(node.name), node.attributes);
  node.children.forEach((child) => walkXmlTree(child, visitor));
  visitor.onClose();
};

export const attributeValues = (
  attributes: Record<string, string>,
  local: string,
  namespaces: Set<string>,
): string[] =>
  Object.entries(attributes).flatMap(([key, value]) => {
    const attribute = xmlName(key);
    return attribute.local === local && namespaces.has(attribute.namespace) ? [value] : [];
  });

export const isMainElement = (name: XmlName, locals: Set<string>): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && locals.has(name.local);

export type ElementTest = (name: XmlName, attributes: Record<string, string>) => boolean;

export const someElement = (part: unknown, matches: ElementTest): boolean => {
  const found = { any: false };
  walkXmlTree(part, {
    onOpen: (name, attributes) => {
      if (matches(name, attributes)) found.any = true;
    },
    onClose: () => undefined,
    onText: () => undefined,
  });
  return found.any;
};
