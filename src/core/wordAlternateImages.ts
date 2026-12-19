import { READS_ALL, VML, VML_READS_ALL } from "./wordReadPlaces.js";
import {
  attributeValues,
  MAIN_NAMESPACES,
  MARKUP_COMPATIBILITY,
  type XmlName,
  xmlName,
} from "./wordXmlTree.js";

// Word reads an alternate content's choice and mammoth its fallback; an image's description is
// kept in the reading, so every branch must hold the same images, described alike, where mammoth
// reads them. An image mammoth does not reach, or whose description it cannot read, is refused.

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
const VML_NAMESPACES = new Set([VML]);
const OFFICE = new Set(["urn:schemas-microsoft-com:office:office"]);
const COMPATIBILITY = new Set([MARKUP_COMPATIBILITY]);
const NO_NAMESPACE = new Set([""]);
const FRAMES = new Set(["inline", "anchor"]);
// mammoth's path from a drawing frame to each picture it reads.
const BLIP_PATH: [Set<string>, string][] = [
  [DRAWING_MAIN, "graphic"],
  [DRAWING_MAIN, "graphicData"],
  [PICTURE, "pic"],
  [PICTURE, "blipFill"],
  [DRAWING_MAIN, "blip"],
];
const UNREAD = JSON.stringify(["unread"]);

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

const isTextBox = (element: Element): boolean => is(element, MAIN_NAMESPACES, "txbxContent");

// mammoth names both forms of a namespace alike and keeps the attribute it assigned last.
const lastValue = (element: Element, local: string, namespaces: Set<string>): string | undefined =>
  attributeValues(element.attributes, local, namespaces).at(-1);

const isBlank = (value: string | undefined): boolean => value === undefined || /^\s*$/.test(value);

const image = (description: string): string => JSON.stringify(["image", description]);

const isImage = (element: Element): boolean =>
  is(element, DRAWING_MAIN, "blip") || is(element, VML_NAMESPACES, "imagedata");

// Pictures and VML images below this element, outside text boxes, which Word may show.
const countImages = (element: Element): number =>
  isTextBox(element)
    ? 0
    : (isImage(element) ? 1 : 0) +
      element.children.reduce((sum, child) => sum + countImages(child), 0);

const pathBlips = (frame: Element): Element[] =>
  BLIP_PATH.reduce<Element[]>(
    (found, [namespaces, local]) =>
      found.flatMap((element) => element.children.filter((child) => is(child, namespaces, local))),
    [frame],
  );

const hasImageFile = (blip: Element): boolean =>
  !isBlank(lastValue(blip, "embed", RELATIONSHIPS)) ||
  !isBlank(lastValue(blip, "link", RELATIONSHIPS));

const frameDescription = (frame: Element): string => {
  const properties = frame.children.find((child) => is(child, DRAWING, "docPr"));
  if (properties === undefined) return "";
  const descr = lastValue(properties, "descr", NO_NAMESPACE);
  return (isBlank(descr) ? lastValue(properties, "title", NO_NAMESPACE) : descr) ?? "";
};

const frameTokens = (frame: Element): string[] => {
  const read = pathBlips(frame).filter(hasImageFile);
  const tokens = read.map(() => image(frameDescription(frame)));
  return countImages(frame) > read.length ? [...tokens, UNREAD] : tokens;
};

// mammoth looks a VML image's title up under a name it never gives it, so it reads none.
const imageDataTokens = (element: Element): string[] =>
  isBlank(lastValue(element, "id", RELATIONSHIPS)) || !isBlank(lastValue(element, "title", OFFICE))
    ? [UNREAD]
    : [image("")];

const readsChildren = (element: Element): boolean =>
  (MAIN_NAMESPACES.has(element.name.namespace) && READS_ALL.has(element.name.local)) ||
  (VML_NAMESPACES.has(element.name.namespace) && VML_READS_ALL.has(element.name.local));

// A VML shape's own description, which mammoth does not read either.
const hasShapeDescription = (element: Element): boolean =>
  VML_NAMESPACES.has(element.name.namespace) && !isBlank(lastValue(element, "alt", NO_NAMESPACE));

const firstFallback = (alternate: Element): Element[] =>
  alternate.children.filter((child) => is(child, COMPATIBILITY, "Fallback")).slice(0, 1);

// The images mammoth reads under this element, in order, outside text boxes.
const descriptions = (element: Element): string[] => {
  if (isTextBox(element)) return [];
  if (FRAMES.has(element.name.local) && DRAWING.has(element.name.namespace))
    return frameTokens(element);
  if (is(element, VML_NAMESPACES, "imagedata")) return imageDataTokens(element);
  if (is(element, COMPATIBILITY, "AlternateContent"))
    return firstFallback(element).flatMap((fallback) => fallback.children.flatMap(descriptions));
  if (hasShapeDescription(element) && countImages(element) > 0) return [UNREAD];
  if (readsChildren(element)) return element.children.flatMap(descriptions);
  return countImages(element) > 0 ? [UNREAD] : [];
};

// Each choice and each fallback by the images it holds; a missing kind of branch holds none.
const branchDescriptions = (alternate: Element): string[][] =>
  ["Choice", "Fallback"].flatMap((local) => {
    const found = alternate.children
      .filter((child) => is(child, COMPATIBILITY, local))
      .map((branch) => branch.children.flatMap(descriptions));
    return found.length === 0 ? [[]] : found;
  });

const branchesDiffer = (alternate: Element): boolean => {
  const branches = branchDescriptions(alternate);
  const listed = new Set(branches.map((tokens) => JSON.stringify(tokens)));
  return listed.size > 1 || branches.some((tokens) => tokens.includes(UNREAD));
};

const differs = (element: Element): boolean =>
  (is(element, COMPATIBILITY, "AlternateContent") && branchesDiffer(element)) ||
  element.children.some(differs);

export const hasAlternateImageDifference = (tree: unknown): boolean =>
  asElement(tree).some(differs);
