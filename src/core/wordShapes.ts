import { MAIN_NAMESPACES, MARKUP_COMPATIBILITY, walkXmlTree, type XmlName } from "./wordXmlTree.js";

const VML = "urn:schemas-microsoft-com:vml";
const WORD_SHAPES = "http://schemas.microsoft.com/office/word/2010/wordprocessingShape";

// Parts of an old-style shape that only give its outline, line, fill or formulas, never text.
// mammoth warns on each and drops it with whatever it holds.
const SHAPE_DETAILS = ["path", "stroke", "fill", "formulas"];

// mammoth names a VML element with the v: prefix whatever the file wrote. The whole warning is
// matched, as a name may hold characters JavaScript reads as spaces.
export const SHAPE_DETAIL_WARNINGS = new Set(
  SHAPE_DETAILS.map((local) => `An unrecognised element was ignored: v:${local}`),
);

export const SHAPE_TEXT_MESSAGE =
  "Word の図形の中に、ただし君が読めない置き方の文字（ワードアート、テキストボックスでない図形の文字、読めない置き方のテキストボックスなど）があり、そこの文字が抜けてしまいます。その文字を図形の外の普通の段落に移すか、PDF かテキストで保存し直してください";

// story: text mammoth reads. chain: a shape mammoth opens on its way to a box. textbox: inside
// v:textbox. frame: any other part of a shape, where mammoth reads no text at all.
type Place = "story" | "chain" | "textbox" | "frame";

const isMain = (name: XmlName, local: string): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && name.local === local;
const isVml = (name: XmlName, locals: string[]): boolean =>
  name.namespace === VML && locals.includes(name.local);

// The elements mammoth's body reader follows from a picture down to v:textbox.
const CHAIN_SHAPES = ["shape", "rect", "roundrect", "group"];
const opensChain = (name: XmlName): boolean =>
  isMain(name, "pict") || isMain(name, "object") || isVml(name, CHAIN_SHAPES);
const opensShape = (name: XmlName): boolean =>
  opensChain(name) || isMain(name, "drawing") || name.namespace === VML;

// A newer-style box in a Choice is compared with its fallback before it counts as read.
const isComparedBox = (open: XmlName[]): boolean =>
  open.at(-1)?.namespace === WORD_SHAPES &&
  open.at(-1)?.local === "txbx" &&
  open.some((outer) => outer.namespace === MARKUP_COMPATIBILITY && outer.local === "Choice");

// Where a drawing places itself; these elements hold numbers and keywords, never shown text.
const PLACEMENT_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing",
]);

const isUnreadText = (place: Place | undefined, parent: XmlName | undefined, text: string) =>
  (place ?? "story") !== "story" &&
  text.trim() !== "" &&
  !PLACEMENT_NAMESPACES.has(parent?.namespace ?? "");

type Step = { place: Place; refused: boolean };

const insideShape = (place: Place, name: XmlName, open: XmlName[]): Step => {
  const box = isMain(name, "txbxContent");
  if (box && (place === "textbox" || (place === "frame" && isComparedBox(open))))
    return { place: "story", refused: false };
  if (place === "chain" && opensChain(name)) return { place: "chain", refused: false };
  if (place === "chain" && isVml(name, ["textbox"])) return { place: "textbox", refused: false };
  return { place: "frame", refused: box || MAIN_NAMESPACES.has(name.namespace) };
};

const stepInto = (place: Place, name: XmlName, open: XmlName[]): Step => {
  if (isVml(name, ["textpath"])) return { place: "frame", refused: true };
  if (place !== "story") return insideShape(place, name, open);
  if (!opensShape(name)) return { place: "story", refused: false };
  return { place: opensChain(name) ? "chain" : "frame", refused: false };
};

// Permits text in a shape only inside a box mammoth reads; anything else there is refused,
// including some shapes Word would show, as mammoth skips parts of a shape without a warning.
export const hasUnreadShapeText = (part: unknown): boolean => {
  const open: XmlName[] = [];
  const places: Place[] = [];
  const refused: boolean[] = [];
  walkXmlTree(part, {
    onOpen: (name) => {
      const step = stepInto(places.at(-1) ?? "story", name, open);
      refused.push(step.refused);
      open.push(name);
      places.push(step.place);
    },
    onClose: () => void (open.pop(), places.pop()),
    onText: (text) => void refused.push(isUnreadText(places.at(-1), open.at(-1), text)),
  });
  return refused.includes(true);
};
