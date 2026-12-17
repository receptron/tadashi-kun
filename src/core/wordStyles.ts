import { attributeValues, isMainElement, MAIN_NAMESPACES, someElement } from "./wordXmlTree.js";

// mammoth reads superscript only from a run's own formatting; one set through a style
// (inherited or overridden) would turn 10² into 102, so styled scripts are refused.
const VERTICAL_ALIGN = new Set(["vertAlign"]);
const SCRIPTS = new Set(["superscript", "subscript"]);

export const hasStyledScript = (styles: unknown): boolean =>
  someElement(
    styles,
    (name, attributes) =>
      isMainElement(name, VERTICAL_ALIGN) &&
      attributeValues(attributes, "val", MAIN_NAMESPACES).some((value) => SCRIPTS.has(value)),
  );

export const STYLED_SCRIPT_MESSAGE =
  "Word のスタイルの定義に、上付き・下付きの設定があります。使っていないスタイルでも止まります。スタイルの定義から上付き・下付きを外して文字に直接付けるか、PDF かテキストで保存し直してください";
