import { READS_ALL, VML, VML_READS_ALL } from "./wordReadPlaces.js";
import {
  attributeValues,
  isRecord,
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
// Revisions mammoth drops whole, and the tool reads as Word's final text, so neither shows a picture.
const DROPPED_REVISIONS = new Set(["del", "moveFrom"]);
// The SVG copy Word saves inside a picture, shown in place of that same picture.
const SVG_COPY = new Set(["http://schemas.microsoft.com/office/drawing/2016/SVG/main"]);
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
// mammoth moves what a w:pict holds to after the paragraph that holds it.
type Reading = { inline: Token[]; deferred: Token[] };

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

const firstChild = (element: Element, local: string): Element[] =>
  element.children.filter((child) => is(child, MAIN_NAMESPACES, local)).slice(0, 1);

// Content mammoth drops and Word's final view does not show: revisions and deleted table rows.
const isDropped = (element: Element): boolean =>
  (MAIN_NAMESPACES.has(element.name.namespace) && DROPPED_REVISIONS.has(element.name.local)) ||
  (is(element, MAIN_NAMESPACES, "tr") &&
    firstChild(element, "trPr").some((properties) => firstChild(properties, "del").length > 0));

const readsChildren = (element: Element): boolean =>
  (MAIN_NAMESPACES.has(element.name.namespace) &&
    READS_ALL.has(element.name.local) &&
    !isDropped(element)) ||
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

const firstContent = (control: Element): Element[] =>
  control.children.filter((child) => is(child, MAIN_NAMESPACES, "sdtContent")).slice(0, 1);

const inline = (tokens: Token[]): Reading => ({ inline: tokens, deferred: [] });

const joined = (readings: Reading[]): Reading => ({
  inline: readings.flatMap((reading) => reading.inline),
  deferred: readings.flatMap((reading) => reading.deferred),
});

const frameReading = (frame: Element): Reading => {
  const description = frameDescription(frame);
  return inline(
    pathBlips(frame)
      .filter(hasImageFile)
      .map(() => description),
  );
};

const childrenReading = (element: Element): Reading => {
  const read = joined(element.children.map(mammothReading));
  if (is(element, MAIN_NAMESPACES, "pict"))
    return { inline: [], deferred: [...read.deferred, ...read.inline] };
  if (is(element, MAIN_NAMESPACES, "p")) return inline([...read.inline, ...read.deferred]);
  return read;
};

// The pictures mammoth reads under this element, as its body reader does.
function mammothReading(element: Element): Reading {
  if (isFrame(element)) return frameReading(element);
  if (is(element, VML_NAMESPACES, "imagedata"))
    return inline(isBlank(lastValue(element, "id", RELATIONSHIPS)) ? [] : [""]);
  const only = is(element, COMPATIBILITY, "AlternateContent")
    ? firstFallback(element)
    : is(element, MAIN_NAMESPACES, "sdt")
      ? firstContent(element)
      : undefined;
  if (only !== undefined)
    return joined(only.flatMap((child) => child.children.map(mammothReading)));
  return readsChildren(element) ? childrenReading(element) : inline([]);
}

const mammothTokens = (alternate: Element): Token[] => {
  const read = mammothReading(alternate);
  return [...read.inline, ...read.deferred];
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
  pointsAtFile(element);

const holdsPicture = (element: Element): boolean =>
  !isDropped(element) && (isPictureLike(element) || element.children.some(holdsPicture));

const OFF = new Set(["0", "false", "off"]);
const isOn = (value: string | undefined): boolean =>
  !isBlank(value) && !OFF.has((value ?? "").trim().toLowerCase());

// Word does not show a frame marked hidden on itself or on its properties.
const isHiddenFrame = (frame: Element): boolean =>
  isOn(lastValue(frame, "hidden", NO_NAMESPACE)) ||
  frame.children.some(
    (child) => is(child, DRAWING, "docPr") && isOn(lastValue(child, "hidden", NO_NAMESPACE)),
  );

const isHiddenShape = (element: Element): boolean =>
  VML_NAMESPACES.has(element.name.namespace) &&
  /(?:^|;)\s*visibility\s*:\s*hidden\s*(?:;|$)/i.test(
    lastValue(element, "style", NO_NAMESPACE) ?? "",
  );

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
    if (isDropped(element)) return [];
    if (readable.has(element)) return [description, ...element.children.flatMap(walk)];
    if (is(element, MAIN_NAMESPACES, "txbxContent")) return element.children.flatMap(wordTokens);
    const link = DRAWING_MAIN.has(element.name.namespace) && PICTURE_LINKS.has(element.name.local);
    if (link || is(element, SVG_COPY, "svgBlip")) return element.children.flatMap(walk);
    if (isPictureLike(element)) return [UNREAD];
    return element.children.flatMap(walk);
  };
  return frame.children.flatMap(walk);
};

// A paragraph whose mark is deleted, which mammoth joins to the next one, as its reader tests it.
const hasDeletedMark = (paragraph: Element): boolean =>
  paragraph.children
    .filter((child) => is(child, MAIN_NAMESPACES, "pPr"))
    .slice(0, 1)
    .flatMap((properties) =>
      properties.children.filter((child) => is(child, MAIN_NAMESPACES, "rPr")).slice(0, 1),
    )
    .some((marks) => marks.children.some((child) => is(child, MAIN_NAMESPACES, "del")));

const controlWordTokens = (control: Element): Token[] => {
  const content = firstContent(control);
  const rest = control.children.filter((child) => !content.includes(child));
  return rest.some(holdsPicture)
    ? [UNREAD]
    : content.flatMap((child) => child.children.flatMap(wordTokens));
};

// The pictures Word may show under this element, or UNREAD where it is not known how.
const wordTokens = (element: Element): Token[] => {
  if (isDropped(element)) return [];
  if (isHiddenShape(element) || (isFrame(element) && isHiddenFrame(element)))
    return holdsPicture(element) ? [UNREAD] : [];
  if (isFrame(element)) return frameWordTokens(element);
  if (is(element, MAIN_NAMESPACES, "sdt")) return controlWordTokens(element);
  if (is(element, MAIN_NAMESPACES, "p") && hasDeletedMark(element) && holdsPicture(element))
    return [UNREAD];
  if (is(element, VML_NAMESPACES, "imagedata")) return plainImageData(element) ? [""] : [UNREAD];
  // A nested alternate is compared on its own as well, so one of its branches stands for all.
  if (is(element, COMPATIBILITY, "AlternateContent")) return branchWordTokens(element)[0] ?? [];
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

const alternateDiffers = (alternate: Element): boolean => {
  const read = mammothTokens(alternate);
  return branchWordTokens(alternate).some((shown) => !sameTokens(shown, read));
};

const descendants = (element: Element): Element[] => [
  element,
  ...element.children.flatMap(descendants),
];

const liveDescendants = (element: Element): Element[] =>
  isDropped(element) ? [] : [element, ...element.children.flatMap(liveDescendants)];

// VML shape templates, by id, that give a shape using them a picture or a description.
type Templates = { pictured: Set<string>; described: Set<string> };

const templateIds = (templates: Element[], test: (template: Element) => boolean): Set<string> =>
  new Set(templates.filter(test).map((template) => lastValue(template, "id", NO_NAMESPACE) ?? ""));

const shapeTemplates = (root: Element): Templates => {
  const templates = descendants(root).filter((element) => is(element, VML_NAMESPACES, "shapetype"));
  return {
    pictured: templateIds(templates, (template) => template.children.some(holdsPicture)),
    described: templateIds(
      templates,
      (template) => !isBlank(lastValue(template, "alt", NO_NAMESPACE)),
    ),
  };
};

const inheritsPicture = (shape: Element, templates: Templates): boolean => {
  if (!VML_NAMESPACES.has(shape.name.namespace)) return false;
  const id = (lastValue(shape, "type", NO_NAMESPACE) ?? "").replace(/^#/, "");
  if (id === "") return false;
  return (
    templates.pictured.has(id) || (templates.described.has(id) && shape.children.some(holdsPicture))
  );
};

const alternateUsesTemplate = (alternate: Element, templates: Templates): boolean =>
  branches(alternate).some((branch) =>
    liveDescendants(branch).some((shape) => inheritsPicture(shape, templates)),
  );

const differs = (element: Element, templates: Templates): boolean =>
  !isDropped(element) &&
  ((is(element, COMPATIBILITY, "AlternateContent") &&
    (alternateDiffers(element) || alternateUsesTemplate(element, templates))) ||
    element.children.some((child) => differs(child, templates)));

export const hasAlternateImageDifference = (tree: unknown): boolean =>
  asElement(tree).some((root) => differs(root, shapeTemplates(root)));
