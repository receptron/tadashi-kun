import { MAIN_NAMESPACES, walkXmlTree, type XmlName } from "./wordXmlTree.js";

// A property kept only as tracked history (tcPrChange and the like) is not in force.
const HISTORY_NAME = /PrChange$/;

const isMain = (name: XmlName, local: string | RegExp): boolean =>
  MAIN_NAMESPACES.has(name.namespace) &&
  (typeof local === "string" ? name.local === local : local.test(name.local));

// Whether a Word part has a vertical merge in force anywhere. mammoth does not say which table it
// gave up merging, so the reader judges the whole document by this.
export const hasRowMerge = (part: unknown): boolean => {
  const scan = { history: [false], found: false };
  walkXmlTree(part, {
    onOpen: (name) => {
      const inHistory = scan.history.at(-1) === true || isMain(name, HISTORY_NAME);
      if (!inHistory && isMain(name, "vMerge")) scan.found = true;
      scan.history.push(inHistory);
    },
    onClose: () => {
      scan.history.pop();
    },
    onText: () => undefined,
  });
  return scan.found;
};
