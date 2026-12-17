import {
  attributeValues,
  isMainElement,
  MAIN_NAMESPACES,
  someElement,
  type XmlName,
} from "./wordXmlTree.js";

// vanish hides text in Word while it stays in the file; a rule there is one the reader never sees.
// mammoth reads Word's names by namespace, whatever prefix the file binds to it, and so does this.
// Only one value that is plainly off, in the element's own namespace, turns it off; anything less
// certain is not guessed at.
const HIDING = new Set(["vanish", "specVanish"]);
const OFF_VALUES = new Set(["0", "false", "off"]);

const isTurnedOff = (name: XmlName, attributes: Record<string, string>): boolean => {
  const values = attributeValues(attributes, "val", MAIN_NAMESPACES);
  const own = attributeValues(attributes, "val", new Set([name.namespace]));
  return values.length === 1 && own.length === 1 && OFF_VALUES.has(own[0] ?? "");
};

export const hasHiddenText = (part: unknown): boolean =>
  someElement(
    part,
    (name, attributes) => isMainElement(name, HIDING) && !isTurnedOff(name, attributes),
  );

export const HIDDEN_TEXT_MESSAGE =
  "Word で隠した文字（隠し文字）があります。画面に出ない文字が条文に混ざらないよう、隠し文字を消すか、PDF かテキストで保存し直してください";

// Defining a style as hidden is enough, whether or not any text uses it, so deleting text does not help.
export const HIDDEN_STYLE_MESSAGE =
  "Word のスタイルに、文字を隠す設定（隠し文字）があります。使っていないスタイルでも止まります。スタイルの定義から隠し文字の設定を外して隠し文字を消すか、PDF かテキストで保存し直してください";
