import {
  attributeValues,
  MAIN_NAMESPACES,
  MARKUP_COMPATIBILITY,
  walkXmlTree,
  type XmlName,
} from "./wordXmlTree.js";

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
  ...["body", "footnote", "endnote", "comment", "p", "r", "hyperlink", "tbl", "tr", "tc"],
  ...["customXml", "ins", "moveTo", "smartTag", "object", "drawing", "pict", "txbxContent"],
  ...["sdtContent", "del", "moveFrom"],
]);
// Parents mammoth reads one child of: the first of that name.
const FIRST_ONLY = new Map([
  ["document", "body"],
  ["sdt", "sdtContent"],
]);
// Note and comment parts, whose readers take each note or comment but not the separator lines.
const NOTE_PARTS = new Map([
  ["footnotes", "footnote"],
  ["endnotes", "endnote"],
  ["comments", "comment"],
]);
const SEPARATORS = new Set(["separator", "continuationSeparator"]);
const VML_READS_ALL = new Set(["roundrect", "shape", "textbox", "group", "rect"]);
const TEXT_HOLDERS = new Set(["t", "instrText", "delText", "delInstrText"]);

const isMain = (name: XmlName, local: string): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && name.local === local;
const isCompatibility = (name: XmlName, local: string): boolean =>
  name.namespace === MARKUP_COMPATIBILITY && name.local === local;
const keyOf = (name: XmlName): string => `{${name.namespace}}${name.local}`;

// read: mammoth reads it. unread: mammoth drops it with whatever it holds. choice: Word's own
// branch of alternate content, which the alternate-content check compares with mammoth's.
type Place = "read" | "unread" | "choice";
type Frame = { name: XmlName; place: Place; inParagraph: boolean; seen: Set<string> };
type Attributes = Record<string, string>;

const isSeparator = (attributes: Attributes): boolean =>
  attributeValues(attributes, "type", MAIN_NAMESPACES).some((type) => SEPARATORS.has(type));

const readsMainChild = (parent: Frame, child: XmlName, attributes: Attributes): boolean => {
  const local = parent.name.local;
  if (READS_ALL.has(local)) return true;
  const only = FIRST_ONLY.get(local);
  if (only !== undefined) return isMain(child, only) && !parent.seen.has(keyOf(child));
  const note = NOTE_PARTS.get(local);
  return note !== undefined && isMain(child, note) && !isSeparator(attributes);
};

const readsChild = (parent: Frame, child: XmlName, attributes: Attributes): boolean => {
  const name = parent.name;
  if (MAIN_NAMESPACES.has(name.namespace)) return readsMainChild(parent, child, attributes);
  if (name.namespace === VML) return VML_READS_ALL.has(name.local);
  if (isCompatibility(name, "Fallback")) return true;
  if (!isCompatibility(name, "AlternateContent")) return false;
  return isCompatibility(child, "Fallback") && !parent.seen.has(keyOf(child));
};

// A picture's content is placed by the paragraph around it; outside a paragraph mammoth drops it.
const placeOf = (parent: Frame | undefined, child: XmlName, attributes: Attributes): Place => {
  if (parent === undefined) return "read";
  if (parent.place !== "read") return parent.place;
  if (isCompatibility(parent.name, "AlternateContent") && isCompatibility(child, "Choice"))
    return "choice";
  if (isMain(child, "pict") && !parent.inParagraph) return "unread";
  return readsChild(parent, child, attributes) ? "read" : "unread";
};

const isShownText = (frame: Frame | undefined, text: string): boolean => {
  if (frame === undefined || frame.place === "choice" || text.trim() === "") return false;
  if (PLACEMENT_NAMESPACES.has(frame.name.namespace)) return false;
  return (
    frame.place === "unread" ||
    !TEXT_HOLDERS.has(frame.name.local) ||
    !MAIN_NAMESPACES.has(frame.name.namespace)
  );
};

const opened = (parent: Frame | undefined, name: XmlName, attributes: Attributes): Frame => {
  const frame = {
    name,
    place: placeOf(parent, name, attributes),
    inParagraph: (parent?.inParagraph ?? false) || isMain(name, "p"),
    seen: new Set<string>(),
  };
  parent?.seen.add(keyOf(name));
  return frame;
};

// Permits text only where mammoth reads it: in w:t and its kin, inside elements whose children
// mammoth reads. Anything else is refused, as mammoth drops it without a warning.
export const dropsStoryText = (part: unknown): boolean => {
  const frames: Frame[] = [];
  const found = { any: false };
  walkXmlTree(part, {
    onOpen: (name, attributes) => {
      const frame = opened(frames.at(-1), name, attributes);
      if (frame.place === "unread" && isMain(name, "sym")) found.any = true;
      frames.push(frame);
    },
    onClose: () => void frames.pop(),
    onText: (text) => {
      if (isShownText(frames.at(-1), text)) found.any = true;
    },
  });
  return found.any;
};

export const DROPPED_TEXT_MESSAGE =
  "Word ファイルの内部で、ただし君が読み取れない場所に文字があり、そこの文字が抜けてしまいます。元のファイルを残し、Word で開いて別名で保存し直してから使ってください";
