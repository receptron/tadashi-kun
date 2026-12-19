import { READS_ALL, VML, VML_READS_ALL } from "./wordReadPlaces.js";
import {
  attributeValues,
  MAIN_NAMESPACES,
  MARKUP_COMPATIBILITY,
  type XmlName,
  xmlName,
} from "./wordXmlTree.js";

// Word may show any branch of alternate content, and mammoth reads the first fallback. The
// descriptions of the pictures Word may show, read as Word reads them, must equal those mammoth
// reads, in order. A picture Word may show in a form not listed here is refused outright.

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
// Links on a picture, which name a target rather than a picture.
const PICTURE_LINKS = new Set(["hlinkClick", "hlinkHover"]);
// Attributes that point at a file outside the part, as a picture's source does.
const FILE_POINTERS: [string, Set<string>][] = [
  ["src", NO_NAMESPACE],
  ["href", NO_NAMESPACE],
  ["href", OFFICE],
  ["relid", OFFICE],
];
// mammoth's path from a drawing frame to each picture it reads.
const BLIP_PATH: [Set<string>, string][] = [
  [DRAWING_MAIN, "graphic"],
  [DRAWING_MAIN, "graphicData"],
  [PICTURE, "pic"],
  [PICTURE, "blipFill"],
  [DRAWING_MAIN, "blip"],
];

const UNREAD = Symbol("unread");
// A picture by its description; one string is shared by every picture of a frame.
type Token = string | typeof UNREAD;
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

const isFrame = (element: Element): boolean =>
  DRAWING.has(element.name.namespace) && FRAMES.has(element.name.local);

// mammoth names both forms of a namespace alike and keeps the attribute it assigned last.
const lastValue = (element: Element, local: string, namespaces: Set<string>): string | undefined =>
  attributeValues(element.attributes, local, namespaces).at(-1);

const isBlank = (value: string | undefined): boolean => value === undefined || /^\s*$/.test(value);

const readsChildren = (element: Element): boolean =>
  (MAIN_NAMESPACES.has(element.name.namespace) && READS_ALL.has(element.name.local)) ||
  (VML_NAMESPACES.has(element.name.namespace) && VML_READS_ALL.has(element.name.local));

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

const firstFallback = (alternate: Element): Element[] =>
  alternate.children.filter((child) => is(child, COMPATIBILITY, "Fallback")).slice(0, 1);

// The pictures mammoth reads under this element, as its body reader does.
const mammothTokens = (element: Element): Token[] => {
  if (isFrame(element)) {
    const description = frameDescription(element);
    return pathBlips(element)
      .filter(hasImageFile)
      .map(() => description);
  }
  if (is(element, VML_NAMESPACES, "imagedata"))
    return isBlank(lastValue(element, "id", RELATIONSHIPS)) ? [] : [""];
  if (is(element, COMPATIBILITY, "AlternateContent"))
    return firstFallback(element).flatMap((fallback) => fallback.children.flatMap(mammothTokens));
  return readsChildren(element) ? element.children.flatMap(mammothTokens) : [];
};

const pointsAtFile = (element: Element): boolean =>
  !MAIN_NAMESPACES.has(element.name.namespace) &&
  (Object.entries(element.attributes).some(
    ([key, value]) => RELATIONSHIPS.has(xmlName(key).namespace) && !isBlank(value),
  ) ||
    FILE_POINTERS.some(([local, namespaces]) => !isBlank(lastValue(element, local, namespaces))));

const isPictureLike = (element: Element): boolean =>
  is(element, DRAWING_MAIN, "blip") ||
  is(element, VML_NAMESPACES, "imagedata") ||
  is(element, VML_NAMESPACES, "image") ||
  pointsAtFile(element);

const holdsPicture = (element: Element): boolean =>
  isPictureLike(element) || element.children.some(holdsPicture);

// A VML image Word shows without a description, the one form mammoth reads alike.
const plainImageData = (element: Element): boolean =>
  !isBlank(lastValue(element, "id", RELATIONSHIPS)) &&
  isBlank(lastValue(element, "title", OFFICE)) &&
  isBlank(lastValue(element, "alt", NO_NAMESPACE)) &&
  element.children.length === 0;

// Inside a frame Word shows the pictures on mammoth's path and those in its text boxes.
const frameWordTokens = (frame: Element): Token[] => {
  const readable = new Set(pathBlips(frame).filter(hasImageFile));
  const description = frameDescription(frame);
  const walk = (element: Element): Token[] => {
    if (readable.has(element)) return [description];
    if (is(element, MAIN_NAMESPACES, "txbxContent")) return element.children.flatMap(wordTokens);
    if (DRAWING_MAIN.has(element.name.namespace) && PICTURE_LINKS.has(element.name.local))
      return [];
    if (isPictureLike(element)) return [UNREAD];
    return element.children.flatMap(walk);
  };
  return frame.children.flatMap(walk);
};

// The pictures Word may show under this element, or UNREAD where it is not known how.
const wordTokens = (element: Element): Token[] => {
  if (isFrame(element)) return frameWordTokens(element);
  if (is(element, VML_NAMESPACES, "imagedata")) return plainImageData(element) ? [""] : [UNREAD];
  if (is(element, COMPATIBILITY, "AlternateContent"))
    return alternateDiffers(element) ? [UNREAD] : (branchWordTokens(element)[0] ?? []);
  const describedShape =
    VML_NAMESPACES.has(element.name.namespace) && !isBlank(lastValue(element, "alt", NO_NAMESPACE));
  if (describedShape && element.children.some(holdsPicture)) return [UNREAD];
  if (readsChildren(element)) return element.children.flatMap(wordTokens);
  return holdsPicture(element) ? [UNREAD] : [];
};

const branches = (alternate: Element): Element[] =>
  alternate.children.filter(
    (child) => is(child, COMPATIBILITY, "Choice") || is(child, COMPATIBILITY, "Fallback"),
  );

const branchWordTokens = (alternate: Element): Token[][] =>
  branches(alternate).map((branch) => branch.children.flatMap(wordTokens));

const sameTokens = (left: Token[], right: Token[]): boolean =>
  left.length === right.length && left.every((token, index) => token === right[index]);

function alternateDiffers(alternate: Element): boolean {
  const read = mammothTokens(alternate);
  return branchWordTokens(alternate).some(
    (shown) => shown.includes(UNREAD) || !sameTokens(shown, read),
  );
}

const differs = (element: Element): boolean =>
  (is(element, COMPATIBILITY, "AlternateContent") && alternateDiffers(element)) ||
  element.children.some(differs);

export const hasAlternateImageDifference = (tree: unknown): boolean =>
  asElement(tree).some(differs);
