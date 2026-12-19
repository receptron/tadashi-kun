import { MAIN_NAMESPACES, MARKUP_COMPATIBILITY, type XmlName, xmlName } from "./wordXmlTree.js";

// Word reads an alternate content's choice and mammoth its fallback; an image's description is
// kept in the reading, so the two branches must describe the same images outside text boxes.

const RELATIONSHIPS = new Set([
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  "http://purl.oclc.org/ooxml/officeDocument/relationships",
]);
const DRAWING = new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing",
]);
const DRAWING_MAIN = new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/main",
  "http://purl.oclc.org/ooxml/drawingml/main",
]);
const PICTURE = new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/picture",
  "http://purl.oclc.org/ooxml/drawingml/picture",
]);
const VML = new Set(["urn:schemas-microsoft-com:vml"]);
const OFFICE = new Set(["urn:schemas-microsoft-com:office:office"]);
const FRAMES = new Set(["inline", "anchor"]);
// mammoth's path from a drawing frame to each picture it reads.
const BLIP_PATH: [Set<string>, string][] = [
  [DRAWING_MAIN, "graphic"],
  [DRAWING_MAIN, "graphicData"],
  [PICTURE, "pic"],
  [PICTURE, "blipFill"],
  [DRAWING_MAIN, "blip"],
];

type Element = { name: XmlName; attributes: Record<string, string>; children: Element[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const asElement = (node: unknown): Element[] => {
  if (!isRecord(node) || node.type !== "element" || typeof node.name !== "string") return [];
  const attributes: Record<string, string> = {};
  if (isRecord(node.attributes))
    Object.entries(node.attributes).forEach(([key, value]) => {
      if (typeof value === "string") attributes[key] = value;
    });
  const children = Array.isArray(node.children) ? node.children.flatMap(asElement) : [];
  return [{ name: xmlName(node.name), attributes, children }];
};

const is = (element: Element, namespaces: Set<string>, local: string): boolean =>
  namespaces.has(element.name.namespace) && element.name.local === local;

const attribute = (element: Element, namespaces: Set<string>, local: string): string | undefined =>
  Object.entries(element.attributes).find(([key]) => {
    const name = xmlName(key);
    return (
      name.local === local &&
      (namespaces.size === 0 ? name.namespace === "" : namespaces.has(name.namespace))
    );
  })?.[1];

const NO_NAMESPACE = new Set<string>();
const isBlank = (value: string | undefined): boolean => value === undefined || /^\s*$/.test(value);

const frameDescriptions = (frame: Element): string[] => {
  const properties = frame.children.find((child) => is(child, DRAWING, "docPr"));
  const descr = properties === undefined ? undefined : attribute(properties, NO_NAMESPACE, "descr");
  const title = properties === undefined ? undefined : attribute(properties, NO_NAMESPACE, "title");
  const description = (isBlank(descr) ? title : descr) ?? "";
  const blips = BLIP_PATH.reduce<Element[]>(
    (found, [namespaces, local]) =>
      found.flatMap((element) => element.children.filter((child) => is(child, namespaces, local))),
    [frame],
  );
  return blips.map(() => description);
};

const imageData = (element: Element): string[] =>
  attribute(element, RELATIONSHIPS, "id") === undefined
    ? []
    : [attribute(element, OFFICE, "title") ?? ""];

const isCompatibility = (element: Element, local: string): boolean =>
  element.name.namespace === MARKUP_COMPATIBILITY && element.name.local === local;

// The images mammoth reads under this element, outside text boxes, each by its description.
const descriptions = (element: Element): string[] => {
  if (MAIN_NAMESPACES.has(element.name.namespace) && element.name.local === "txbxContent")
    return [];
  if (FRAMES.has(element.name.local) && DRAWING.has(element.name.namespace))
    return frameDescriptions(element);
  if (is(element, VML, "imagedata")) return imageData(element);
  const inside = isCompatibility(element, "AlternateContent")
    ? element.children.filter((child) => isCompatibility(child, "Fallback")).slice(0, 1)
    : element.children;
  return inside.flatMap(descriptions);
};

const NO_BRANCH = [JSON.stringify([])];

// Each choice and each fallback by the images it holds; a missing kind of branch holds none.
const branchDescriptions = (alternate: Element): string[] =>
  ["Choice", "Fallback"].flatMap((local) => {
    const found = alternate.children
      .filter((child) => isCompatibility(child, local))
      .map((branch) => JSON.stringify(branch.children.flatMap(descriptions)));
    return found.length === 0 ? NO_BRANCH : found;
  });

const differs = (element: Element): boolean =>
  (isCompatibility(element, "AlternateContent") && new Set(branchDescriptions(element)).size > 1) ||
  element.children.some(differs);

export const hasAlternateImageDifference = (tree: unknown): boolean =>
  asElement(tree).some(differs);
