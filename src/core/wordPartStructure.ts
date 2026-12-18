import { lineDigest } from "./sourceChange.js";
import { openToken } from "./wordAlternates.js";
import { walkXmlTree } from "./wordXmlTree.js";

// Every element, attribute and text of a part but the copy identifiers, so any other edit to the
// part changes it, including marks a save may add; a needless re-ask beats a missed move.
export const partStructureDigest = (part: unknown): string => {
  const tokens = lineDigest();
  walkXmlTree(part, {
    onOpen: (name, attributes) => tokens.add(openToken(name, attributes)),
    onClose: () => tokens.add(">"),
    onText: (text) => tokens.add(JSON.stringify(text)),
  });
  return tokens.digest();
};
