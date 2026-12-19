import { effectiveValue } from "./wordNumberingKeys.js";
import { reservedStyleType } from "./wordReservedStyleNames.js";
import { isMainElement, MAIN_NAMESPACES, someElement, walkXmlTree } from "./wordXmlTree.js";

export const TABLE_STYLE_NUMBERING_MESSAGE =
  "Word ファイルの表のスタイルに段落番号や箇条書きが付いていて、ただし君の使う変換の道具はそれを読まないため、表の中の段落の番号が Word と違って読まれるかもしれません。表のスタイルから番号の設定を削除し（必要なら各段落に番号を直接付けて）保存し直してから使ってください。設定を削除できない場合は、番号が見える PDF に保存し直して使ってください";

const WHOLE_NUMBERING = "style>pPr>numPr";
const PART_NUMBERING = "style>tblStylePr>pPr>numPr";
const NAME = "style>name";
const TABLE_TYPE = "table";

// One style directly under the root, as far as it has been read.
type StyleSeen = { type: string | undefined; name: string | undefined; numbered: boolean };

// Word may take a style under a name it keeps for table styles as a table style, whatever the type.
const isTableStyle = (style: StyleSeen): boolean =>
  style.type === TABLE_TYPE || reservedStyleType(style.name) === TABLE_TYPE;

const noteProperty = (style: StyleSeen, at: string, attributes: Record<string, string>): void => {
  if (at === NAME) style.name = effectiveValue(attributes, "val");
  if (at === WHOLE_NUMBERING) style.numbered = true;
};

// Whether a table style brings numbering; a part's numbering counts whatever the style's type.
export const tableStylesNumbered = (styles: unknown): boolean => {
  const path: string[] = [];
  const seen: StyleSeen[] = [];
  const found = { any: false };
  walkXmlTree(styles, {
    onOpen: (name, attributes) => {
      const local = MAIN_NAMESPACES.has(name.namespace) ? name.local : "";
      if (path.length === 1 && local === "style")
        seen.push({ type: effectiveValue(attributes, "type"), name: undefined, numbered: false });
      path.push(local);
      const at = path.slice(1).join(">");
      if (at === PART_NUMBERING) found.any = true;
      const style = seen.at(-1);
      if (style !== undefined && path[1] === "style") noteProperty(style, at, attributes);
    },
    onClose: () => void path.pop(),
    onText: () => undefined,
  });
  return found.any || seen.some((style) => style.numbered && isTableStyle(style));
};

const TABLE = new Set(["tbl"]);

export const hasTable = (story: unknown): boolean =>
  someElement(story, (name) => isMainElement(name, TABLE));
