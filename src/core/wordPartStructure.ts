import { lineDigest } from "./sourceChange.js";
import { openToken } from "./wordAlternates.js";
import { isMainElement, walkXmlTree } from "./wordXmlTree.js";

// Empty marks Word adds or drops on a save that changes nothing it shows.
const RESAVED_MARKS = new Set([
  "proofErr",
  "lastRenderedPageBreak",
  "bookmarkStart",
  "bookmarkEnd",
]);

// Every element, attribute and text of a part but the copy identifiers and those marks, so any
// other edit to the part changes it; what a mark holds still counts, where it stands.
export const partStructureDigest = (part: unknown): string => {
  const tokens = lineDigest();
  const written: boolean[] = [];
  walkXmlTree(part, {
    onOpen: (name, attributes) => {
      const isMark = isMainElement(name, RESAVED_MARKS);
      written.push(!isMark);
      if (!isMark) tokens.add(openToken(name, attributes));
    },
    onClose: () => {
      if (written.pop() === true) tokens.add(">");
    },
    onText: (text) => tokens.add(JSON.stringify(text)),
  });
  return tokens.digest();
};
