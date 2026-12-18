import { MAIN_NAMESPACES, MARKUP_COMPATIBILITY, type XmlName } from "./wordXmlTree.js";

// Word reads an alternate content's choice and mammoth its fallback. Word writes one shape only: in
// a run, a choice then a fallback, each holding one drawing whose only Word content is in text boxes,
// the same in both, with the fallback's boxes where mammoth reads them. Anything else is refused,
// except a drawing's own settings, such as its position, chosen in alternate content with no text
// and no image description.

const RELATIONSHIPS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WORD_2010 = "http://schemas.microsoft.com/office/word/2010/wordml";
const BRANCHES = ["Choice", "Fallback"];
const DRAWINGS = new Set(["drawing", "pict"]);
// Marks that show nothing, which Word numbers apart in each branch.
const UNSHOWN = new Set(["bookmarkStart", "bookmarkEnd"]);

type Alternate = {
  children: string[];
  branches: string[];
  // The open branch's text-box content, and how deep inside a text box the walk is.
  open: string[] | undefined;
  boxDepth: number;
  drawings: number;
  wordContent: boolean;
  inDrawingSettings: boolean;
  wellFormed: boolean;
};
export type AlternateTracker = Alternate[];

const isMain = (name: XmlName | undefined, local: string): boolean =>
  name !== undefined && MAIN_NAMESPACES.has(name.namespace) && name.local === local;

const isCompatibility = (name: XmlName | undefined, local: string): boolean =>
  name?.namespace === MARKUP_COMPATIBILITY && name.local === local;

const isBranch = (name: XmlName | undefined): boolean =>
  BRANCHES.some((local) => isCompatibility(name, local));

const isUnshown = (name: XmlName): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && UNSHOWN.has(name.local);

// Identifiers Word gives each copy on its own: relationship ids, paragraph ids, save ids.
const isCopyIdentifier = (key: string): boolean =>
  key.startsWith(`{${RELATIONSHIPS}}`) ||
  key === `{${WORD_2010}}paraId` ||
  key === `{${WORD_2010}}textId` ||
  /^(\{[^}]*\})?rsid/.test(key);

const openToken = (name: XmlName, attributes: Record<string, string>): string => {
  const kept = Object.entries(attributes)
    .filter(([key]) => !isCopyIdentifier(key))
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify(["<", name.namespace, name.local, kept]);
};

const record = (tracker: AlternateTracker, token: string): void => {
  tracker.forEach((alternate) => {
    if (alternate.boxDepth > 0) alternate.open?.push(token);
  });
};

const isDrawing = (name: XmlName): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && DRAWINGS.has(name.local);

const onBranchChild = (top: Alternate, element: XmlName, parents: (XmlName | undefined)[]) => {
  const [parent, grandparent] = parents;
  if (isCompatibility(parent, "AlternateContent")) {
    top.children.push(isBranch(element) ? element.local : "");
    top.open = [];
    top.drawings = 0;
  } else if (isBranch(parent) && isCompatibility(grandparent, "AlternateContent")) {
    top.drawings += 1;
    if (!isDrawing(element)) top.wellFormed = false;
  } else if (top.open !== undefined && top.boxDepth === 0 && MAIN_NAMESPACES.has(element.namespace))
    // Outside its text boxes a drawing holds no Word content that either reader would show alike.
    top.wellFormed = false;
};

const onTextBox = (tracker: AlternateTracker, readable: boolean, parent?: XmlName): void => {
  const top = tracker.at(-1);
  if (top !== undefined && (isBranch(parent) || isCompatibility(parent, "AlternateContent")))
    top.wellFormed = false;
  // Inside an outer choice mammoth reads nothing; that choice equals its fallback, checked there.
  const inChoice = tracker.slice(0, -1).some((outer) => outer.children.at(-1) === "Choice");
  if (top?.open !== undefined && top.boxDepth === 0 && top.children.at(-1) === "Fallback")
    top.wellFormed &&= readable || inChoice;
  tracker.forEach((alternate) => {
    if (alternate.open !== undefined) alternate.boxDepth += 1;
  });
};

const DRAWING_NAMESPACE = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const DRAWING_FRAMES = new Set(["anchor", "inline"]);
// mammoth keeps the first image description as the picture's alternative text, which is compared;
// only a drawing in this namespace has its settings let through, so only its description matters.
const isDescription = (name: XmlName): boolean =>
  name.namespace === DRAWING_NAMESPACE && name.local === "docPr";

export const alternateOpen = (
  tracker: AlternateTracker,
  element: XmlName,
  attributes: Record<string, string>,
  parents: (XmlName | undefined)[],
  readable: boolean,
): void => {
  if (isCompatibility(element, "AlternateContent")) {
    record(tracker, openToken(element, attributes));
    const inRun = isMain(parents[0], "r");
    const inDrawingSettings =
      parents[0]?.namespace === DRAWING_NAMESPACE && DRAWING_FRAMES.has(parents[0].local);
    tracker.push({
      children: [],
      branches: [],
      open: undefined,
      boxDepth: 0,
      drawings: 0,
      wordContent: false,
      inDrawingSettings,
      wellFormed: inRun,
    });
    return;
  }
  if (MAIN_NAMESPACES.has(element.namespace) || isDescription(element))
    tracker.forEach((alternate) => {
      alternate.wordContent = true;
    });
  if (isMain(element, "txbxContent")) onTextBox(tracker, readable, parents[0]);
  else {
    const top = tracker.at(-1);
    if (top !== undefined) onBranchChild(top, element, parents);
  }
  if (!isUnshown(element)) record(tracker, openToken(element, attributes));
};

export const alternateText = (tracker: AlternateTracker, text: string): void => {
  record(tracker, JSON.stringify(["t", text]));
};

const closeAlternate = (tracker: AlternateTracker): boolean => {
  const alternate = tracker.pop();
  if (alternate === undefined) return true;
  const shape = alternate.children.join(" ") === BRANCHES.join(" ");
  const same = alternate.branches.every((content) => content === alternate.branches[0]);
  record(tracker, "</>");
  if (alternate.inDrawingSettings && !alternate.wordContent) return true;
  return alternate.wellFormed && shape && same;
};

// Whether everything closed so far is a shape Word and mammoth read alike.
export const alternateClose = (
  tracker: AlternateTracker,
  element: XmlName,
  parent: XmlName | undefined,
): boolean => {
  if (isCompatibility(element, "AlternateContent")) return closeAlternate(tracker);
  if (!isUnshown(element)) record(tracker, "</>");
  if (isMain(element, "txbxContent"))
    tracker.forEach((alternate) => {
      if (alternate.open !== undefined) alternate.boxDepth -= 1;
    });
  const top = tracker.at(-1);
  if (top?.open !== undefined && isBranch(element) && isCompatibility(parent, "AlternateContent")) {
    if (top.drawings !== 1) top.wellFormed = false;
    top.branches.push(top.open.join(""));
    top.open = undefined;
  }
  return true;
};
