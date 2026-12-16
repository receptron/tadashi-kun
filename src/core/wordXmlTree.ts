// A Word part as mammoth's own XML reader gives it, with names left as {namespace}local so the
// checks read exactly the elements, attributes and text that mammoth converts.
export type XmlName = { namespace: string; local: string };

export type XmlVisitor = {
  onOpen: (name: XmlName, attributes: Record<string, string>) => void;
  onClose: () => void;
  onText: (text: string) => void;
};

type XmlElement = { name: string; attributes: Record<string, string>; children: unknown[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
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
  if (!isRecord(node)) throw new Error("Word の部品を読めませんでした");
  if (node.type === "text" && typeof node.value === "string") return visitor.onText(node.value);
  if (!isXmlElement(node)) throw new Error("Word の部品を読めませんでした");
  visitor.onOpen(xmlName(node.name), node.attributes);
  node.children.forEach((child) => walkXmlTree(child, visitor));
  visitor.onClose();
};
