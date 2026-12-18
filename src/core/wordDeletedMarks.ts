import { isMainElement, type XmlName } from "./wordXmlTree.js";

// What a paragraph may hold and still carry nothing mammoth reads when it moves the paragraph's
// children into the next paragraph it reads: mammoth skips each of these, and Word shows none.
const UNREAD_CHILDREN = new Set([
  "pPr",
  "del",
  "bookmarkEnd",
  "proofErr",
  "commentRangeStart",
  "commentRangeEnd",
]);

export const carriesReadContent = (child: XmlName): boolean =>
  !isMainElement(child, UNREAD_CHILDREN);

// Paragraphs holding something mammoth reads, and the elements in which a deleted mark left such
// a paragraph's content waiting, so it would move wherever the next paragraph mammoth reads is.
export type CarryTracker<Frame extends object> = {
  carrying: WeakSet<Frame>;
  carriedPast: WeakSet<Frame>;
  // Paragraphs counted in reading order, the deleted-mark paragraphs still waiting in each
  // element for a plain one, and those that never met one: Word may show those apart.
  paragraphs: number;
  waiting: WeakMap<Frame, number[]>;
  unmerged: number[];
};

type Framed = { name: XmlName };
const PARAGRAPH = new Set(["p"]);

export const newCarryTracker = <Frame extends object>(): CarryTracker<Frame> => ({
  carrying: new WeakSet(),
  carriedPast: new WeakSet(),
  paragraphs: 0,
  waiting: new WeakMap(),
  unmerged: [],
});

export const onCarryChild = <Frame extends Framed>(
  tracker: CarryTracker<Frame>,
  child: XmlName,
  parent?: Frame,
): void => {
  if (parent !== undefined && isMainElement(parent.name, PARAGRAPH) && carriesReadContent(child))
    tracker.carrying.add(parent);
};

// A paragraph's content lands in the next plain paragraph; a deleted mark carries it further on.
export const onCarryClose = <Frame extends Framed>(
  tracker: CarryTracker<Frame>,
  frame: Frame,
  markDeleted: boolean,
  parent?: Frame,
): void => {
  if (parent === undefined || !isMainElement(frame.name, PARAGRAPH)) return;
  tracker.paragraphs += 1;
  if (!markDeleted) {
    tracker.carriedPast.delete(parent);
    tracker.waiting.delete(parent);
    return;
  }
  if (tracker.carrying.has(frame)) tracker.carriedPast.add(parent);
  tracker.waiting.set(parent, [...(tracker.waiting.get(parent) ?? []), tracker.paragraphs]);
};

const endWaiting = <Frame extends Framed>(tracker: CarryTracker<Frame>, element: Frame): void => {
  tracker.unmerged.push(...(tracker.waiting.get(element) ?? []));
  tracker.waiting.delete(element);
};

// Whether content still being carried leaves this element as it ends.
export const carriesPastEnd = <Frame extends Framed>(
  tracker: CarryTracker<Frame>,
  element: Frame,
): boolean => {
  endWaiting(tracker, element);
  return tracker.carriedPast.has(element);
};

const QUIET_SIBLINGS = new Set(["bookmarkStart", "bookmarkEnd", "proofErr"]);

// Whether opening this child of a story sends content still being carried past where it lands.
export const movesPastStory = <Frame extends Framed>(
  tracker: CarryTracker<Frame>,
  child: XmlName,
  parent?: Frame,
): boolean => {
  if (parent === undefined || isMainElement(child, QUIET_SIBLINGS)) return false;
  if (isMainElement(child, PARAGRAPH)) return false;
  endWaiting(tracker, parent);
  return tracker.carriedPast.has(parent);
};
