import { MAIN_NAMESPACES, MARKUP_COMPATIBILITY, walkXmlTree, type XmlName } from "./wordXmlTree.js";

export const REPEATED_PROPERTIES_MESSAGE =
  "Word ファイルの中に、同じところに同じ指定（段落・文字・表・行・マスの書式、チェック欄の印など）が二つ書かれている部分があり、ただし君は一つ目しか読めないので、マスの位置や隠し文字を取り違えるおそれがあります。Word で開いて保存し直してから使ってください";

const WORD_2010 = "http://schemas.microsoft.com/office/word/2010/wordml";
const DRAWING_NAMESPACES = new Set([
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  "http://purl.oclc.org/ooxml/drawingml/wordprocessingDrawing",
]);
// mammoth takes the first body under the main part's root, whatever the root is named.
const PART_ROOT = "(root)";

// What mammoth reads only once, as "parent>element" (or "*>element" for any parent) to what it
// holds; regenerate from grep -nE 'first(OrEmpty)?\(|readStyle\(' node_modules/mammoth/lib/docx/*.js.
// A second w:sdtContent is left to the content control check, which names it.
export const READ_ONCE: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    [PART_ROOT]: ["body"],
    "*>p": ["pPr"],
    "p>pPr": ["rPr", "pStyle", "jc", "numPr", "ind"],
    "pPr>rPr": ["del"],
    "pPr>numPr": ["ilvl", "numId"],
    "*>r": ["rPr"],
    "r>rPr": [
      ...["rStyle", "sz", "vertAlign", "rFonts", "b", "u", "i"],
      ...["strike", "caps", "smallCaps", "highlight"],
    ],
    "*>tbl": ["tblPr"],
    "tbl>tblPr": ["tblStyle"],
    "*>tr": ["trPr"],
    "tr>trPr": ["del", "tblHeader"],
    "*>tc": ["tcPr"],
    "tc>tcPr": ["gridSpan", "vMerge"],
    "*>sdt": ["sdtPr"],
    "sdt>sdtPr": ["w14:checkbox"],
    "sdtPr>w14:checkbox": ["w14:checked"],
    "*>fldChar": ["ffData"],
    "fldChar>ffData": ["checkBox"],
    "ffData>checkBox": ["checked", "default"],
    "*>style": ["name", "pPr"],
    "style>pPr": ["numPr"],
    "*>lvl": ["numFmt", "pStyle"],
    "*>abstractNum": ["numStyleLink"],
    "*>num": ["abstractNumId"],
    "*>wp:inline": ["wp:docPr"],
    "*>wp:anchor": ["wp:docPr"],
    "*>mc:AlternateContent": ["mc:Fallback"],
  }).map(([parent, children]) => [parent, new Set(children)]),
);

// The name as the table spells it; "" for a namespace mammoth does not read here.
const keyOf = (name: XmlName): string => {
  if (MAIN_NAMESPACES.has(name.namespace)) return name.local;
  if (name.namespace === WORD_2010) return `w14:${name.local}`;
  if (DRAWING_NAMESPACES.has(name.namespace)) return `wp:${name.local}`;
  return name.namespace === MARKUP_COMPATIBILITY ? `mc:${name.local}` : "";
};

type Frame = { key: string; path: string; kinds: Set<string>; skipped: boolean };

const readOnceUnder = (frame: Frame): ReadonlySet<string> | undefined =>
  READ_ONCE.get(frame.path) ?? READ_ONCE.get(`*>${frame.key}`);

// mammoth never reads the earlier properties a tracked change keeps; it reads a part's root whatever
// its name.
const skipsContent = (key: string, parent: Frame, isRoot: boolean): boolean =>
  parent.skipped || (!isRoot && key.endsWith("PrChange"));

const childFrame = (key: string, parent: Frame, isRoot: boolean): Frame => ({
  key,
  path: isRoot ? PART_ROOT : `${parent.key}>${key}`,
  kinds: new Set(),
  skipped: skipsContent(key, parent, isRoot),
});

type Walk = { root: Frame; frames: Frame[]; found: boolean };

const onOpening = (walk: Walk, name: XmlName): void => {
  const parent = walk.frames.at(-1) ?? walk.root;
  const key = keyOf(name);
  if (!parent.skipped && readOnceUnder(parent)?.has(key)) {
    if (parent.kinds.has(key)) walk.found = true;
    parent.kinds.add(key);
  }
  walk.frames.push(childFrame(key, parent, walk.frames.length === 1));
};

// Whether a second copy under one parent is there, where mammoth reads the first and Word may not.
export const hasRepeatedProperties = (part: unknown): boolean => {
  const root: Frame = { key: "", path: "", kinds: new Set(), skipped: false };
  const walk: Walk = { root, frames: [root], found: false };
  walkXmlTree(part, {
    onOpen: (name) => onOpening(walk, name),
    onClose: () => {
      walk.frames.pop();
    },
    onText: () => undefined,
  });
  return walk.found;
};
