import type { XmlName } from "./wordXmlTree.js";

export const ATTRIBUTE_TWINS_MESSAGE =
  "Word ファイルの中に、一つの指定に同じ名前の値が二つの書き方で書かれていて、どちらが使われるか確かめられません。Word で開いて、Word 形式のまま保存し直してから使ってください";

// mammoth's own namespace table: the ordinary and strict forms of one namespace share a prefix,
// so they read as the same name, and the later attribute wins.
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
  ["http://schemas.openxmlformats.org/package/2006/content-types", "content-types"],
  ["http://schemas.openxmlformats.org/package/2006/relationships", "relationships"],
  ["http://schemas.openxmlformats.org/markup-compatibility/2006", "mc"],
  ["urn:schemas-microsoft-com:vml", "v"],
  ["urn:schemas-microsoft-com:office:word", "office-word"],
  ["http://schemas.microsoft.com/office/word/2010/wordml", "wordml"],
]);

// As mammoth's reader names it: mapped prefix, else the namespace in braces, else the bare name.
const mammothName = ({ namespace, local }: XmlName): string => {
  if (namespace === "") return local;
  const prefix = MAMMOTH_PREFIXES.get(namespace);
  return prefix === undefined ? `{${namespace}}${local}` : `${prefix}:${local}`;
};

const hasTwins = (attributes: XmlName[]): boolean =>
  new Set(attributes.map(mammothName)).size < attributes.length;

// Each element's attributes as the parser names them, before mammoth keeps only the later twin.
export const hasAttributeTwins = (elements: XmlName[][]): boolean => elements.some(hasTwins);
