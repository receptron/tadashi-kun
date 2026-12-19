import { effectiveValue } from "./wordNumberingKeys.js";
import { MAIN_NAMESPACES, walkXmlTree, type XmlName } from "./wordXmlTree.js";

// Numbering as written on a paragraph or a style: either half may be missing.
export type NumberingRef = { numId: string | undefined; ilvl: string | undefined };
// listed: the paragraph writes its own numbering, even an empty one.
export type ParagraphNumbering = NumberingRef & { style: string | undefined; listed: boolean };
export type StyleEntry = {
  id: string | undefined;
  type: string | undefined;
  name: string | undefined;
  isDefault: boolean;
  basedOn: (string | undefined)[];
  numbering: NumberingRef | undefined;
};

const OFF = new Set(["0", "false", "off"]);

const keyOf = (name: XmlName): string => (MAIN_NAMESPACES.has(name.namespace) ? name.local : "");

type Scan<T> = { path: string[]; open: T[]; found: T[] };

const walkKeys = <T>(
  part: unknown,
  scan: Scan<T>,
  onOpen: (key: string, attributes: Record<string, string>) => void,
  onClose: (key: string) => void,
): T[] => {
  walkXmlTree(part, {
    onOpen: (name, attributes) => {
      const key = keyOf(name);
      onOpen(key, attributes);
      scan.path.push(key);
    },
    onClose: () => onClose(scan.path.pop() ?? ""),
    onText: () => undefined,
  });
  return scan.found;
};

// The last names of the path, so "p>pPr>numPr" reads the same at any depth.
const tail = (path: string[], count: number): string => path.slice(-count).join(">");

// A number or level written without a value: mammoth treats it as absent, Word's reading is unknown.
export const MISSING_VALUE = "";

// mammoth reads the first of each; a second is refused before this is used.
const readRef = (ref: NumberingRef, key: string, value: string | undefined): void => {
  if (key === "ilvl" && ref.ilvl === undefined) ref.ilvl = value ?? MISSING_VALUE;
  if (key === "numId" && ref.numId === undefined) ref.numId = value ?? MISSING_VALUE;
};

const onParagraphOpen = (
  scan: Scan<ParagraphNumbering>,
  key: string,
  attributes: Record<string, string>,
) => {
  if (key === "p")
    scan.open.push({ style: undefined, numId: undefined, ilvl: undefined, listed: false });
  const paragraph = scan.open.at(-1);
  if (paragraph === undefined) return;
  const value = effectiveValue(attributes, "val");
  if (tail(scan.path, 2) === "p>pPr" && key === "pStyle") paragraph.style ??= value;
  if (tail(scan.path, 2) === "p>pPr" && key === "numPr") paragraph.listed = true;
  if (tail(scan.path, 3) === "p>pPr>numPr") readRef(paragraph, key, value);
};

// Each different paragraph numbering in a story, once.
export const paragraphNumberings = (story: unknown): ParagraphNumbering[] => {
  const scan: Scan<ParagraphNumbering> = { path: [], open: [], found: [] };
  const seen = new Set<string>();
  return walkKeys(
    story,
    scan,
    (key, attributes) => onParagraphOpen(scan, key, attributes),
    (key) => {
      if (key !== "p") return;
      const paragraph = scan.open.pop();
      const id = JSON.stringify(paragraph);
      if (paragraph === undefined || seen.has(id)) return;
      seen.add(id);
      scan.found.push(paragraph);
    },
  );
};

const openStyle = (attributes: Record<string, string>): StyleEntry => ({
  id: effectiveValue(attributes, "styleId"),
  type: effectiveValue(attributes, "type"),
  name: undefined,
  isDefault: !OFF.has((effectiveValue(attributes, "default") ?? "0").toLowerCase()),
  basedOn: [],
  numbering: undefined,
});

const onStyleOpen = (scan: Scan<StyleEntry>, key: string, attributes: Record<string, string>) => {
  const at = scan.path.slice(1).join(">");
  // Only a direct child of the root is a style; an ignored wrapper's path also reads as empty.
  if (scan.path.length === 1 && key === "style") scan.found.push(openStyle(attributes));
  const style = scan.found.at(-1);
  if (style === undefined) return;
  const value = effectiveValue(attributes, "val");
  if (at === "style" && key === "basedOn") style.basedOn.push(value);
  if (at === "style" && key === "name") style.name ??= value;
  if (at === "style>pPr" && key === "numPr")
    style.numbering ??= { numId: undefined, ilvl: undefined };
  if (at === "style>pPr>numPr" && style.numbering !== undefined)
    readRef(style.numbering, key, value);
};

// The styles directly under the part's root, with the numbering each writes itself.
export const styleEntries = (styles: unknown): StyleEntry[] => {
  const scan: Scan<StyleEntry> = { path: [], open: [], found: [] };
  return walkKeys(
    styles,
    scan,
    (key, attributes) => onStyleOpen(scan, key, attributes),
    () => undefined,
  );
};

const DEFAULT_PROPERTIES = "docDefaults>pPrDefault>pPr";

// Word applies numbering in the document's paragraph defaults to every paragraph, and a style named
// there may bring its own; neither is something mammoth reads.
const DEFAULT_NUMBERING_SOURCES = new Set(["numPr", "pStyle"]);

export const defaultsNumbered = (styles: unknown): boolean => {
  const scan: Scan<true> = { path: [], open: [], found: [] };
  const found = walkKeys(
    styles,
    scan,
    (key) => {
      if (scan.path.slice(1).join(">") === DEFAULT_PROPERTIES && DEFAULT_NUMBERING_SOURCES.has(key))
        scan.found.push(true);
    },
    () => undefined,
  );
  return found.length > 0;
};
