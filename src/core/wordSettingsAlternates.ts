import { MARKUP_COMPATIBILITY, walkXmlTree } from "./wordXmlTree.js";

export const SETTINGS_ALTERNATE_MESSAGE =
  "Word ファイルの書式や番号の付け方の設定の中に、互換のための書き分け（代替の内容）があり、ただし君は Word と同じように読めません。Word で開いて保存し直してから使ってください";

// Word reads a choice and mammoth a fallback, and the story checks that compare the two do not run
// on styles or numbering; Word files seen so far have no alternate content there.
export const hasSettingsAlternate = (part: unknown): boolean => {
  const found = { any: false };
  walkXmlTree(part, {
    onOpen: (name) => {
      if (name.namespace === MARKUP_COMPATIBILITY) found.any = true;
    },
    onClose: () => undefined,
    onText: () => undefined,
  });
  return found.any;
};
