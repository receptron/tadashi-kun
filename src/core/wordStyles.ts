import {
  attributeValues,
  isMainElement,
  MAIN_NAMESPACES,
  someElement,
  type XmlName,
} from "./wordXmlTree.js";

// mammoth reads superscript only from a run's own formatting; one set through a style
// (inherited or overridden) would turn 10² into 102, so styled scripts are refused.
const VERTICAL_ALIGN = new Set(["vertAlign"]);
const SCRIPTS = new Set(["superscript", "subscript"]);

export const isScriptSetting = (name: XmlName, attributes: Record<string, string>): boolean =>
  isMainElement(name, VERTICAL_ALIGN) &&
  attributeValues(attributes, "val", MAIN_NAMESPACES).some((value) => SCRIPTS.has(value));

export const hasStyledScript = (styles: unknown): boolean => someElement(styles, isScriptSetting);

export const STYLED_SCRIPT_MESSAGE =
  "Word のスタイルの定義に、上付き・下付きの設定があります。ただし君はスタイルで付けた上付き・下付きを読めないので、10² が 102 のように読まれてしまいます（Word が自動で付ける脚注・文末脚注の番号にだけ使う文字のスタイルや、どこにも使っていない文字のスタイルなら止まりません。ただし、番号と同じ書式のまとまりに文字や空白があるときや、既定の文字のスタイルのときは止まります。段落や表のスタイル、文書全体の既定にあるときや、スタイルの識別名に空白などがあって正しく照らし合わせられないときは、使っていなくても止まります）。スタイルの定義から上付き・下付きを外して、文字に直接付けてください（PDF やテキストで保存し直すと、上付き・下付きが消えて同じように読まれます）";
