import { MAIN_NAMESPACES, walkXmlTree, type XmlName } from "./wordXmlTree.js";

export const REPEATED_PROPERTIES_MESSAGE =
  "Word ファイルの中に、同じところに同じ指定（段落・文字・表・行・マスの書式など）が二つ書かれている部分があり、ただし君は一つ目しか読めないので、マスの位置や隠し文字を取り違えるおそれがあります。Word で開いて保存し直してから使ってください";

// mammoth reads each of these only once under its parent; regenerate with
// grep -ohE '(firstOrEmpty|first)\("w:[A-Za-z]+"\)' -r node_modules/mammoth/lib/docx
export const READ_ONCE = new Set([
  ...["abstractNumId", "b", "body", "caps", "checkBox", "checked", "default", "ffData"],
  ...["gridSpan", "highlight", "i", "ilvl", "ind", "jc", "name", "numFmt", "numId"],
  ...["numPr", "numStyleLink", "pPr", "pStyle", "rFonts", "rPr", "sdtPr"],
  ...["smallCaps", "strike", "sz", "tblHeader", "tblPr", "tcPr", "trPr", "u", "vMerge"],
  "vertAlign",
]);
// A second sdtContent is refused already, with its own message, by the content control check.
// mammoth reads a deletion once only as a row's or a run's setting; a paragraph holds many.
const DELETION = "del";
const READS_DELETION_ONCE = new Set(["trPr", "rPr"]);

const isMain = (name: XmlName): boolean => MAIN_NAMESPACES.has(name.namespace);
// A tracked change keeps the earlier properties, which mammoth never reads.
const isChangeRecord = (name: XmlName): boolean => isMain(name) && name.local.endsWith("PrChange");

type Frame = { local: string; kinds: Set<string>; inChange: boolean };

const isReadOnce = (name: XmlName, parent: Frame): boolean =>
  isMain(name) &&
  !parent.inChange &&
  (READ_ONCE.has(name.local) || (name.local === DELETION && READS_DELETION_ONCE.has(parent.local)));

// A second copy could change what Word shows without mammoth seeing it.
export const hasRepeatedProperties = (part: unknown): boolean => {
  const frames: Frame[] = [{ local: "", kinds: new Set(), inChange: false }];
  const found = { any: false };
  walkXmlTree(part, {
    onOpen: (name) => {
      const parent = frames.at(-1) ?? { local: "", kinds: new Set<string>(), inChange: false };
      if (isReadOnce(name, parent)) {
        if (parent.kinds.has(name.local)) found.any = true;
        parent.kinds.add(name.local);
      }
      const inChange = parent.inChange || isChangeRecord(name);
      frames.push({ local: isMain(name) ? name.local : "", kinds: new Set(), inChange });
    },
    onClose: () => {
      frames.pop();
    },
    onText: () => undefined,
  });
  return found.any;
};
