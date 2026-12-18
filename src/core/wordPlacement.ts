import type { XmlName } from "./wordXmlTree.js";

// Where a drawing places itself. mammoth reads none of it, so only the values Word writes there
// pass; anything else would be text that never reaches the clauses.
const PLACEMENT_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing",
]);
const WHOLE_NUMBER = /^-?[0-9]+$/;
const ALIGNMENTS = new Set(["left", "right", "center", "inside", "outside", "top", "bottom"]);
const NUMBER_PLACES = new Set([
  "posOffset",
  "pctWidth",
  "pctHeight",
  "pctPosHOffset",
  "pctPosVOffset",
]);

export const isPlacementText = (name: XmlName | undefined, text: string): boolean => {
  if (name === undefined || !PLACEMENT_NAMESPACES.has(name.namespace)) return false;
  const value = text.trim();
  if (NUMBER_PLACES.has(name.local)) return WHOLE_NUMBER.test(value);
  return name.local === "align" && ALIGNMENTS.has(value);
};
