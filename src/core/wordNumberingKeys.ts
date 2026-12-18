import { attributeValues, isMainElement, MAIN_NAMESPACES, walkXmlTree } from "./wordXmlTree.js";

export const REPEATED_NUMBERING_MESSAGE =
  "Word ファイルの番号の付け方の設定に、同じ番号の定義や同じ段の定義が二つ書かれていて、どちらが使われるか確かめられません。Word で開いて、Word 形式のまま保存し直してから使ってください";

const ABSTRACT_NUM = new Set(["abstractNum"]);
const NUM = new Set(["num"]);
const LEVEL = new Set(["lvl"]);

// mammoth keys each definition by this attribute, wherever the element sits, and a later one
// with the same key replaces the earlier; a level without its index is kept apart from level 0.
const keyOf = (attributes: Record<string, string>, local: string): string =>
  JSON.stringify(attributeValues(attributes, local, MAIN_NAMESPACES));

type NumberingScan = {
  levels: (Set<string> | null)[];
  definitions: Set<string>;
  repeated: boolean;
};

const claim = (scan: NumberingScan, keys: Set<string>, key: string): void => {
  if (keys.has(key)) scan.repeated = true;
  keys.add(key);
};

// mammoth gives an abstract definition every level below it, nested definitions included.
const onLevel = (scan: NumberingScan, key: string): void => {
  scan.levels.forEach((levels) => {
    if (levels !== null) claim(scan, levels, key);
  });
};

export const hasRepeatedNumbering = (part: unknown): boolean => {
  const scan: NumberingScan = { levels: [], definitions: new Set(), repeated: false };
  walkXmlTree(part, {
    onOpen: (name, attributes) => {
      const isAbstract = isMainElement(name, ABSTRACT_NUM);
      if (isAbstract)
        claim(scan, scan.definitions, `abstract ${keyOf(attributes, "abstractNumId")}`);
      if (isMainElement(name, NUM))
        claim(scan, scan.definitions, `num ${keyOf(attributes, "numId")}`);
      if (isMainElement(name, LEVEL)) onLevel(scan, keyOf(attributes, "ilvl"));
      scan.levels.push(isAbstract ? new Set() : null);
    },
    onClose: () => {
      scan.levels.pop();
    },
    onText: () => undefined,
  });
  return scan.repeated;
};
