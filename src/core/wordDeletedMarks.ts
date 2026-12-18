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
};

type Framed = { name: XmlName; awaitsParagraph: boolean };
const PARAGRAPH = new Set(["p"]);

export const newCarryTracker = <Frame extends object>(): CarryTracker<Frame> => ({
  carrying: new WeakSet(),
  carriedPast: new WeakSet(),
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
  if (!markDeleted) tracker.carriedPast.delete(parent);
  else if (tracker.carrying.has(frame)) tracker.carriedPast.add(parent);
};

const QUIET_SIBLINGS = new Set(["bookmarkStart", "bookmarkEnd", "proofErr"]);

// Ends a story's wait for a paragraph at this child, and says whether carried content moves past it.
export const movesPastStory = <Frame extends Framed>(
  tracker: CarryTracker<Frame>,
  child: XmlName,
  parent?: Frame,
): boolean => {
  if (parent?.awaitsParagraph !== true || isMainElement(child, QUIET_SIBLINGS)) return false;
  parent.awaitsParagraph = false;
  return !isMainElement(child, PARAGRAPH) && tracker.carriedPast.has(parent);
};
