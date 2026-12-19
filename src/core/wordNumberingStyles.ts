import { effectiveValue } from "./wordNumberingKeys.js";
import { isMainElement, walkXmlTree, type XmlName } from "./wordXmlTree.js";

export const NUMBERING_STYLE_MESSAGE =
  "Word の番号の付け方の設定で、一つの段落スタイルが、種類の違う番号（番号付きと箇条書き、または違う段）に結び付けられています。そのスタイルの段落をどちらで読むか決まらないので止まります。使っていないスタイルでも止まります。PDF かテキストで保存し直してください";

const ABSTRACT_NUMBERING = new Set(["abstractNum"]);
const LEVEL = new Set(["lvl"]);
const STYLE = new Set(["pStyle"]);
const FORMAT = new Set(["numFmt"]);
const BULLET = "bullet";
// mammoth puts a level written without its index at the top level.
const UNINDEXED_LEVEL = "0";
const ROOT_DEPTH = 0;
const ABSTRACT_DEPTH = 1;
const LEVEL_DEPTH = 2;
const PROPERTY_DEPTH = 3;

type Level = { styles: (string | undefined)[]; formats: (string | undefined)[]; index: string };
type Walk = { depth: number; inAbstract: boolean; level: Level | undefined; levels: Level[] };

const readProperty = (level: Level, name: XmlName, attributes: Record<string, string>): void => {
  if (isMainElement(name, STYLE)) level.styles.push(effectiveValue(attributes, "val"));
  if (isMainElement(name, FORMAT)) level.formats.push(effectiveValue(attributes, "val"));
};

const onOpening = (walk: Walk, name: XmlName, attributes: Record<string, string>): void => {
  if (walk.depth === ABSTRACT_DEPTH) walk.inAbstract = isMainElement(name, ABSTRACT_NUMBERING);
  if (walk.depth === LEVEL_DEPTH && walk.inAbstract && isMainElement(name, LEVEL)) {
    walk.level = {
      styles: [],
      formats: [],
      index: effectiveValue(attributes, "ilvl") ?? UNINDEXED_LEVEL,
    };
    walk.levels.push(walk.level);
  }
  if (walk.depth === PROPERTY_DEPTH && walk.level !== undefined)
    readProperty(walk.level, name, attributes);
  walk.depth += 1;
};

const onClosing = (walk: Walk): void => {
  walk.depth -= 1;
  if (walk.depth === LEVEL_DEPTH) walk.level = undefined;
};

const numberingLevels = (numbering: unknown): Level[] => {
  const walk: Walk = { depth: ROOT_DEPTH, inAbstract: false, level: undefined, levels: [] };
  walkXmlTree(numbering, {
    onOpen: (name, attributes) => onOpening(walk, name, attributes),
    onClose: () => onClosing(walk),
    onText: () => undefined,
  });
  return walk.levels;
};

// mammoth compares a level loosely with a number, so "01" and "1" are one level.
const kindOf = (level: Level): string => `${level.formats[0] !== BULLET}:${Number(level.index)}`;

// mammoth gives a paragraph that names a style, without a whole numbering of its own, the last
// level linked to that style; which one Word uses is unverified, so links of different kinds refuse.
export const hasMixedStyleLevels = (numbering: unknown): boolean => {
  const kinds = new Map<string, Set<string>>();
  numberingLevels(numbering).forEach((level) => {
    const style = level.styles[0];
    if (style === undefined) return;
    kinds.set(style, (kinds.get(style) ?? new Set()).add(kindOf(level)));
  });
  return [...kinds.values()].some((found) => found.size > 1);
};
