import {
  attributeValues,
  isMainElement,
  MAIN_NAMESPACES,
  walkXmlTree,
  type XmlName,
} from "./wordXmlTree.js";

export const REPEATED_NUMBERING_MESSAGE =
  "Word ファイルの番号の付け方の設定に、同じ番号の定義や同じ段の定義が二つ書かれていて、どちらが使われるか確かめられません。Word で開いて、Word 形式のまま保存し直してから使ってください";

const ABSTRACT_NUM = new Set(["abstractNum"]);
const NUM = new Set(["num"]);
const LEVEL = new Set(["lvl"]);
const DEFINITION_DEPTH = 2;
const LEVEL_DEPTH = 3;

// mammoth reads both main namespaces as one attribute name, and the later attribute wins.
export const effectiveValue = (
  attributes: Record<string, string>,
  local: string,
): string | undefined => attributeValues(attributes, local, MAIN_NAMESPACES).at(-1);

// mammoth files each definition under this id as an object key, so a missing id is "undefined".
const definitionKey = (kind: string, attributes: Record<string, string>, local: string): string =>
  `${kind} ${String(effectiveValue(attributes, local))}`;

type NumberingScan = {
  depth: number;
  levels: Set<string> | null;
  unindexed: number;
  definitions: Set<string>;
  repeated: boolean;
};

const claim = (scan: NumberingScan, keys: Set<string>, key: string): void => {
  if (keys.has(key)) scan.repeated = true;
  keys.add(key);
};

// mammoth reads only the definitions directly under the root, and only their direct levels.
const onDefinition = (scan: NumberingScan, name: XmlName, attributes: Record<string, string>) => {
  if (isMainElement(name, NUM))
    claim(scan, scan.definitions, definitionKey("num", attributes, "numId"));
  if (!isMainElement(name, ABSTRACT_NUM)) return;
  claim(scan, scan.definitions, definitionKey("abstract", attributes, "abstractNumId"));
  scan.levels = new Set();
  scan.unindexed = 0;
};

const onLevel = (scan: NumberingScan, levels: Set<string>, attributes: Record<string, string>) => {
  const index = effectiveValue(attributes, "ilvl");
  if (index === undefined) scan.unindexed += 1;
  else claim(scan, levels, index);
};

// The last level without an index stands in for level 0 only when there is no level 0.
const onDefinitionClose = (scan: NumberingScan, levels: Set<string>): void => {
  if (scan.unindexed > 1 && !levels.has("0")) scan.repeated = true;
  scan.levels = null;
};

export const hasRepeatedNumbering = (part: unknown): boolean => {
  const scan: NumberingScan = {
    depth: 0,
    levels: null,
    unindexed: 0,
    definitions: new Set(),
    repeated: false,
  };
  walkXmlTree(part, {
    onOpen: (name, attributes) => {
      scan.depth += 1;
      if (scan.depth === DEFINITION_DEPTH) onDefinition(scan, name, attributes);
      const { levels } = scan;
      if (scan.depth === LEVEL_DEPTH && levels !== null && isMainElement(name, LEVEL))
        onLevel(scan, levels, attributes);
    },
    onClose: () => {
      if (scan.depth === DEFINITION_DEPTH && scan.levels !== null)
        onDefinitionClose(scan, scan.levels);
      scan.depth -= 1;
    },
    onText: () => undefined,
  });
  return scan.repeated;
};
