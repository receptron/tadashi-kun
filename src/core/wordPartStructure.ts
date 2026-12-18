import { shortDigest } from "./sourceChange.js";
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
// other edit to the part changes it.
export const partStructureDigest = (part: unknown): string => {
  const tokens: string[] = [];
  const skipped = { depth: 0 };
  walkXmlTree(part, {
    onOpen: (name, attributes) => {
      if (skipped.depth > 0 || isMainElement(name, RESAVED_MARKS)) skipped.depth += 1;
      else tokens.push(openToken(name, attributes));
    },
    onClose: () => {
      if (skipped.depth > 0) skipped.depth -= 1;
      else tokens.push(">");
    },
    onText: (text) => {
      if (skipped.depth === 0) tokens.push(JSON.stringify(text));
    },
  });
  return shortDigest(tokens.join("\n"));
};
