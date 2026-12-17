import { MAIN_NAMESPACES, walkXmlTree, type XmlName } from "./wordXmlTree.js";

// A property kept only as tracked history (tcPrChange and the like) is not in force.
const HISTORY_NAME = /PrChange$/;

// What mammoth leaves out, a row deleted under tracked changes or deleted and moved-away content,
// is left out with everything inside it, tables included.
type Frame = { local: string; history: boolean; deleted: boolean };
const SKIPPED_CONTENT = new Set(["del", "moveFrom"]);

const localOf = (name: XmlName): string => (MAIN_NAMESPACES.has(name.namespace) ? name.local : "");

const onOpen = (frames: Frame[], name: XmlName): boolean => {
  const local = localOf(name);
  const [grandparent, parent] = frames.slice(-2);
  const history = parent?.history === true || HISTORY_NAME.test(local);
  const skipped = SKIPPED_CONTENT.has(local) && parent?.local !== "trPr";
  frames.push({ local, history, deleted: parent?.deleted === true || skipped });
  if (local === "del" && parent?.local === "trPr" && grandparent?.local === "tr")
    grandparent.deleted = true;
  return !history && local === "vMerge" && parent?.deleted !== true;
};

// Whether a Word part has a vertical merge in force anywhere; mammoth does not say which table it
// gave up merging, so the reader judges the whole document by this.
export const hasRowMerge = (part: unknown): boolean => {
  const frames: Frame[] = [];
  const found = { merge: false };
  walkXmlTree(part, {
    onOpen: (name) => {
      if (onOpen(frames, name)) found.merge = true;
    },
    onClose: () => void frames.pop(),
    onText: () => undefined,
  });
  return found.merge;
};
