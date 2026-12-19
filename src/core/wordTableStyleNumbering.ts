import { effectiveValue } from "./wordNumberingKeys.js";
import { isMainElement, MAIN_NAMESPACES, someElement, walkXmlTree } from "./wordXmlTree.js";

export const TABLE_STYLE_NUMBERING_MESSAGE =
  "Word ファイルの表のスタイルに段落番号や箇条書きが付いていて、ただし君の使う変換の道具はそれを読まないため、表の中の段落の番号が Word と違って読まれるかもしれません。表のスタイルから番号の設定を削除し（必要なら各段落に番号を直接付けて）保存し直してから使ってください。設定を削除できない場合は、番号が見える PDF に保存し直して使ってください";

// Paragraph properties a table style gives its cells, whole or by part (first row, banded rows...).
const NUMBERING_PATHS = new Set(["style>pPr>numPr", "style>tblStylePr>pPr>numPr"]);
const TABLE_TYPE = "table";

// Whether a table style brings numbering; a part's numbering counts whatever the style's type.
export const tableStylesNumbered = (styles: unknown): boolean => {
  const path: string[] = [];
  const types: (string | undefined)[] = [];
  const found = { any: false };
  walkXmlTree(styles, {
    onOpen: (name, attributes) => {
      const local = MAIN_NAMESPACES.has(name.namespace) ? name.local : "";
      if (path.length === 1 && local === "style") types.push(effectiveValue(attributes, "type"));
      path.push(local);
      const at = path.slice(1).join(">");
      const tableOnly = at === "style>pPr>numPr" ? types.at(-1) === TABLE_TYPE : true;
      if (NUMBERING_PATHS.has(at) && tableOnly) found.any = true;
    },
    onClose: () => void path.pop(),
    onText: () => undefined,
  });
  return found.any;
};

const TABLE = new Set(["tbl"]);

export const hasTable = (story: unknown): boolean =>
  someElement(story, (name) => isMainElement(name, TABLE));
