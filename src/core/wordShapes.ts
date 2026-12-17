import { walkXmlTree, type XmlName } from "./wordXmlTree.js";

const VML = "urn:schemas-microsoft-com:vml";

// Parts of an old-style shape that only give its outline, line, fill or formulas, never text.
// mammoth warns on each and drops it; v:textpath is left out, as it holds WordArt text.
const SHAPE_DETAILS = new Set(["path", "stroke", "fill", "formulas"]);
// The only element a detail may hold: one formula of v:formulas.
const FORMULAS = "formulas";
const FORMULA = "f";

// mammoth names a VML element with the v: prefix whatever the file wrote. The whole warning is
// matched, as a name may hold characters JavaScript reads as spaces.
export const SHAPE_DETAIL_WARNINGS = new Set(
  [...SHAPE_DETAILS].map((local) => `An unrecognised element was ignored: v:${local}`),
);

const isDetail = (name: XmlName): boolean =>
  name.namespace === VML && SHAPE_DETAILS.has(name.local);

// Any other parent inside a detail is already reported, so only the local name needs checking.
const isFormulaOf = (parent: XmlName | undefined, name: XmlName): boolean =>
  parent?.local === FORMULAS && name.namespace === VML && name.local === FORMULA;

// A detail holding anything but formulas, or text, would lose that content with it.
export const filledShapeDetail = (part: unknown): string | null => {
  const open: XmlName[] = [];
  const found: string[] = [];
  const insideDetail = (): XmlName | undefined => open.find(isDetail);
  walkXmlTree(part, {
    onOpen: (name) => {
      const detail = insideDetail();
      if (detail !== undefined && !isFormulaOf(open.at(-1), name)) found.push(`v:${detail.local}`);
      open.push(name);
    },
    onClose: () => void open.pop(),
    onText: (text) => {
      const detail = insideDetail();
      if (detail !== undefined && text.trim() !== "") found.push(`v:${detail.local}`);
    },
  });
  return found[0] ?? null;
};
