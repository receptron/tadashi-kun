import { MAIN_NAMESPACES, walkXmlTree, type XmlName } from "./wordXmlTree.js";

// mammoth reads only the first of a repeated properties element (tcPr, rPr, pPr and the like), so
// a second one beside it is silently dropped: a gridSpan written only there moves a checkbox to
// the wrong column, and a vanish written only there hides text the reader still reads. Word writes
// each kind once per parent, though different kinds may sit side by side (a style holds pPr and
// rPr together), so only the same kind twice under one parent is refused. The old form kept as
// tracked history inside a *PrChange element is not in force and is left alone, as elsewhere.
const PROPERTIES_NAME = /Pr$/;
const HISTORY_NAME = /PrChange$/;

type Frame = { seen: Set<string>; history: boolean };

const localOf = (name: XmlName): string => (MAIN_NAMESPACES.has(name.namespace) ? name.local : "");

// Whether a Word part repeats a properties element under one parent, outside tracked history.
export const hasDuplicateProperties = (part: unknown): boolean => {
  const frames: Frame[] = [];
  const found = { duplicate: false };
  walkXmlTree(part, {
    onOpen: (name) => {
      const local = localOf(name);
      const parent = frames[frames.length - 1];
      const history = parent?.history === true || HISTORY_NAME.test(local);
      if (!history && parent !== undefined && PROPERTIES_NAME.test(local)) {
        if (parent.seen.has(local)) found.duplicate = true;
        parent.seen.add(local);
      }
      frames.push({ seen: new Set(), history });
    },
    onClose: () => void frames.pop(),
    onText: () => undefined,
  });
  return found.duplicate;
};

export const DUPLICATE_PROPERTIES_MESSAGE =
  "Word ファイルの中で、同じ書式の指定が二つ書かれた場所があります。変換の道具は一つ目しか読まないため、マスの位置や隠し文字などの書式を取り違えるおそれがあります。Word で開いて保存し直してから使ってください";
