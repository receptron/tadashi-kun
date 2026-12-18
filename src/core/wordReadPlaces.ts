import { MAIN_NAMESPACES, MARKUP_COMPATIBILITY, walkXmlTree, type XmlName } from "./wordXmlTree.js";

const VML = "urn:schemas-microsoft-com:vml";

// Where a drawing places itself; these elements hold numbers and keywords, never shown text.
const PLACEMENT_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing",
  "http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing",
]);

// The Word elements whose every child mammoth's body reader reads, after its own reader table.
// A deletion or a move's old place is dropped on purpose, as Word does not show it as text.
const READS_ALL = new Set([
  ...["document", "body", "footnotes", "footnote", "endnotes", "endnote", "comments", "comment"],
  ...["p", "r", "hyperlink", "tbl", "tr", "tc", "customXml", "ins", "moveTo", "smartTag"],
  ...["object", "drawing", "pict", "txbxContent", "sdtContent", "del", "moveFrom"],
]);
const VML_READS_ALL = new Set(["roundrect", "shape", "textbox", "group", "rect"]);
const TEXT_HOLDERS = new Set(["t", "instrText", "delText", "delInstrText"]);

const isMain = (name: XmlName, locals: Set<string>): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && locals.has(name.local);
const isCompatibility = (name: XmlName, local: string): boolean =>
  name.namespace === MARKUP_COMPATIBILITY && name.local === local;

// read: mammoth reads it. unread: mammoth drops it with whatever it holds. choice: Word's own
// branch of alternate content, which the alternate-content check compares with mammoth's.
type Place = "read" | "unread" | "choice";

const readsChild = (parent: XmlName, child: XmlName): boolean => {
  if (isMain(parent, READS_ALL)) return true;
  if (parent.namespace === VML && VML_READS_ALL.has(parent.local)) return true;
  if (isCompatibility(parent, "Fallback")) return true;
  if (isCompatibility(parent, "AlternateContent")) return isCompatibility(child, "Fallback");
  return isMain(parent, new Set(["sdt"])) && isMain(child, new Set(["sdtContent"]));
};

const placeOf = (place: Place, parent: XmlName | undefined, child: XmlName): Place => {
  if (place !== "read" || parent === undefined) return place;
  if (isCompatibility(parent, "AlternateContent") && isCompatibility(child, "Choice"))
    return "choice";
  return readsChild(parent, child) ? "read" : "unread";
};

const isShownText = (place: Place, parent: XmlName | undefined, text: string): boolean => {
  if (place === "choice" || text.trim() === "") return false;
  if (PLACEMENT_NAMESPACES.has(parent?.namespace ?? "")) return false;
  return place === "unread" || parent === undefined || !isMain(parent, TEXT_HOLDERS);
};

const isUnreadSymbol = (place: Place, name: XmlName): boolean =>
  place === "unread" && isMain(name, new Set(["sym"]));

// Permits text only where mammoth reads it: in w:t and its kin, inside elements whose children
// mammoth reads. Anything else is refused, as mammoth drops it without a warning.
export const dropsStoryText = (part: unknown): boolean => {
  const open: XmlName[] = [];
  const places: Place[] = [];
  const found = { any: false };
  walkXmlTree(part, {
    onOpen: (name) => {
      const place = placeOf(places.at(-1) ?? "read", open.at(-1), name);
      if (isUnreadSymbol(place, name)) found.any = true;
      open.push(name);
      places.push(place);
    },
    onClose: () => void (open.pop(), places.pop()),
    onText: (text) => {
      if (isShownText(places.at(-1) ?? "read", open.at(-1), text)) found.any = true;
    },
  });
  return found.any;
};

export const DROPPED_TEXT_MESSAGE =
  "Word ファイルの中に、Word が普通は書かない置き方の文字（しおりや校正の印の中、書式の指定の中など）があり、ただし君ではそこの文字が抜けてしまいます。Word で開いて、Word 形式のまま保存し直してから使ってください";
