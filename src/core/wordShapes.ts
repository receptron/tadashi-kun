import { walkXmlTree, type XmlName } from "./wordXmlTree.js";

const VML = "urn:schemas-microsoft-com:vml";

// Parts of an old-style shape that only give its outline, line, fill or formulas, never text.
// mammoth warns on each and drops it.
const SHAPE_DETAILS = new Set(["path", "stroke", "fill", "formulas"]);
// The only element a detail may hold: one formula of v:formulas.
const FORMULAS = "formulas";
const FORMULA = "f";

// mammoth names a VML element with the v: prefix whatever the file wrote. The whole warning is
// matched, as a name may hold characters JavaScript reads as spaces.
export const SHAPE_DETAIL_WARNINGS = new Set(
  [...SHAPE_DETAILS].map((local) => `An unrecognised element was ignored: v:${local}`),
);

// Text mammoth never reads wherever it sits: WordArt, and the text of a newer-style drawing.
const WORD_ART = "textpath";
const DRAWING_TEXT = "t";
const DRAWING_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/main",
  "http://purl.oclc.org/ooxml/drawingml/main",
]);

const isWordArt = (name: XmlName): boolean => name.namespace === VML && name.local === WORD_ART;

const isDrawingText = (name: XmlName | undefined): boolean =>
  name !== undefined && DRAWING_NAMESPACES.has(name.namespace) && name.local === DRAWING_TEXT;

const isDetail = (name: XmlName): boolean =>
  name.namespace === VML && SHAPE_DETAILS.has(name.local);

// Any other parent inside a detail is already reported, so only the local name needs checking.
const isFormulaOf = (parent: XmlName | undefined, name: XmlName): boolean =>
  parent?.local === FORMULAS && name.namespace === VML && name.local === FORMULA;

// A detail holding anything but formulas, or text, would lose that content with it.
const detailProblem = (open: XmlName[], name: XmlName): string | null => {
  const detail = open.find(isDetail);
  if (detail === undefined || isFormulaOf(open.at(-1), name)) return null;
  return `v:${detail.local}`;
};

const textProblem = (open: XmlName[], text: string): string | null => {
  if (text.trim() === "") return null;
  if (isDrawingText(open.at(-1))) return "a:t";
  const detail = open.find(isDetail);
  return detail === undefined ? null : `v:${detail.local}`;
};

// Checked in every part mammoth reads, as it skips some parents without a warning.
export const unreadShapeText = (part: unknown): string | null => {
  const open: XmlName[] = [];
  const found: (string | null)[] = [];
  walkXmlTree(part, {
    onOpen: (name) => {
      found.push(isWordArt(name) ? "v:textpath" : detailProblem(open, name));
      open.push(name);
    },
    onClose: () => void open.pop(),
    onText: (text) => void found.push(textProblem(open, text)),
  });
  return found.find((problem) => problem !== null) ?? null;
};
