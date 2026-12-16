import { MAIN_NAMESPACES, MARKUP_COMPATIBILITY, type XmlName } from "./wordXmlTree.js";

// Word reads an alternate content's choice and mammoth its fallback. Word writes one shape only: in
// a run, a choice then a fallback, each holding one drawing, whose text boxes hold the same content.
// Anything else is refused, since the two readers may show different text.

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

const onBranchChild = (top: Alternate, element: XmlName, parents: (XmlName | undefined)[]) => {
  const [parent, grandparent] = parents;
  if (isCompatibility(parent, "AlternateContent")) {
    top.children.push(isBranch(element) ? element.local : "");
    top.open = [];
  } else if (isBranch(parent) && isCompatibility(grandparent, "AlternateContent")) {
    if (!MAIN_NAMESPACES.has(element.namespace) || !DRAWINGS.has(element.local))
      top.wellFormed = false;
  }
};

export const alternateOpen = (
  tracker: AlternateTracker,
  element: XmlName,
  attributes: Record<string, string>,
  parents: (XmlName | undefined)[],
): void => {
  if (isCompatibility(element, "AlternateContent")) {
    record(tracker, openToken(element, attributes));
    const inRun = isMain(parents[0], "r");
    tracker.push({ children: [], branches: [], open: undefined, boxDepth: 0, wellFormed: inRun });
    return;
  }
  const top = tracker.at(-1);
  if (top !== undefined) onBranchChild(top, element, parents);
  if (isMain(element, "txbxContent"))
    tracker.forEach((alternate) => {
      if (alternate.open !== undefined) alternate.boxDepth += 1;
    });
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
    top.branches.push(top.open.join(""));
    top.open = undefined;
  }
  return true;
};
