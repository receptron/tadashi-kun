export const ATTRIBUTE_TWINS_MESSAGE =
  "Word ファイルの中に、一つの指定に同じ名前の値が二つの書き方で書かれていて、どちらが使われるか確かめられません。Word で開いて、Word 形式のまま保存し直してから使ってください";

// mammoth's namespace table (docx/office-xml-reader.js), handed to its own reader so the names,
// and which two of them collide, are decided by mammoth's code rather than a copy of it.
export const MAMMOTH_NAMESPACES: Record<string, string> = {
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main": "w",
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships": "r",
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing": "wp",
  "http://schemas.openxmlformats.org/drawingml/2006/main": "a",
  "http://schemas.openxmlformats.org/drawingml/2006/picture": "pic",
  "http://purl.oclc.org/ooxml/wordprocessingml/main": "w",
  "http://purl.oclc.org/ooxml/officeDocument/relationships": "r",
  "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing": "wp",
  "http://purl.oclc.org/ooxml/drawingml/main": "a",
  "http://purl.oclc.org/ooxml/drawingml/picture": "pic",
  "http://schemas.openxmlformats.org/package/2006/content-types": "content-types",
  "http://schemas.openxmlformats.org/package/2006/relationships": "relationships",
  "http://schemas.openxmlformats.org/markup-compatibility/2006": "mc",
  "urn:schemas-microsoft-com:vml": "v",
  "urn:schemas-microsoft-com:office:word": "office-word",
  "http://schemas.microsoft.com/office/word/2010/wordml": "wordml",
};

// For each element: how many attributes the parser found, and how many mammoth's reader kept.
export type AttributeCount = { parsed: number; kept: number };

export const losesAttribute = (counts: AttributeCount[]): boolean =>
  counts.some(({ parsed, kept }) => kept < parsed);
