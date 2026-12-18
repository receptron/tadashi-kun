import { walkXmlTree, xmlName } from "./wordXmlTree.js";

export const ATTRIBUTE_TWINS_MESSAGE =
  "Word ファイルの中に、一つの指定に同じ名前の値が二つの書き方で書かれていて、どちらが使われるか確かめられません。Word で開いて、Word 形式のまま保存し直してから使ってください";

// mammoth names an attribute by its namespace's prefix in this table, so the ordinary and strict
// forms of one namespace read as the same name, and the later attribute wins.
const MAMMOTH_PREFIXES = new Map([
  ["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "w"],
  ["http://purl.oclc.org/ooxml/wordprocessingml/main", "w"],
  ["http://schemas.openxmlformats.org/officeDocument/2006/relationships", "r"],
  ["http://purl.oclc.org/ooxml/officeDocument/relationships", "r"],
  ["http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing", "wp"],
  ["http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing", "wp"],
  ["http://schemas.openxmlformats.org/drawingml/2006/main", "a"],
  ["http://purl.oclc.org/ooxml/drawingml/main", "a"],
  ["http://schemas.openxmlformats.org/drawingml/2006/picture", "pic"],
  ["http://purl.oclc.org/ooxml/drawingml/picture", "pic"],
]);

const mammothName = (key: string): string => {
  const { namespace, local } = xmlName(key);
  if (namespace === "") return local;
  const prefix = MAMMOTH_PREFIXES.get(namespace);
  return prefix === undefined ? `{${namespace}}${local}` : `${prefix}:${local}`;
};

const hasTwins = (attributes: Record<string, string>): boolean => {
  const keys = Object.keys(attributes);
  return new Set(keys.map(mammothName)).size < keys.length;
};

export const hasAttributeTwins = (part: unknown): boolean => {
  const found = { twins: false };
  walkXmlTree(part, {
    onOpen: (_name, attributes) => {
      if (hasTwins(attributes)) found.twins = true;
    },
    onClose: () => undefined,
    onText: () => undefined,
  });
  return found.twins;
};
