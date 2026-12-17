import { MAIN_NAMESPACES, walkXmlTree } from "./wordXmlTree.js";

// Whether any cell in a Word part takes part in a vertical merge, the one thing mammoth loses
// when something other than rows and cells sits in a table.
export const mergesRows = (part: unknown): boolean => {
  const found = { merge: false };
  walkXmlTree(part, {
    onOpen: (name) => {
      if (MAIN_NAMESPACES.has(name.namespace) && name.local === "vMerge") found.merge = true;
    },
    onClose: () => undefined,
    onText: () => undefined,
  });
  return found.merge;
};
