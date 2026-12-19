import { MAIN_NAMESPACES, walkXmlTree, type XmlName } from "./wordXmlTree.js";

// mammoth names a Word element with the w: prefix whatever the file wrote.
export const TABLE_EXCEPTION_WARNING = "An unrecognised element was ignored: w:tblPrEx";

export const TABLE_EXCEPTION_MESSAGE =
  "Word の表で、一部の行だけに付けた設定（w:tblPrEx）の中に、ただし君が読み取れないものがあり、Word と同じに読めるか確かめられません。元のファイルを残したまま、その表を作り直すか、PDF かテキストで保存し直してください";

const EXCEPTION = "tblPrEx";
const SIDES = ["top", "left", "start", "bottom", "right", "end"];

// What the standard lets a row's exceptions to its table's settings hold: settings only, no text.
const ALLOWED_CHILDREN = new Map<string, Set<string>>([
  [
    EXCEPTION,
    new Set([
      "tblW",
      "jc",
      "tblCellSpacing",
      "tblInd",
      "tblBorders",
      "shd",
      "tblLayout",
      "tblCellMar",
      "tblLook",
      "tblPrExChange",
    ]),
  ],
  ["tblBorders", new Set([...SIDES, "insideH", "insideV"])],
  ["tblCellMar", new Set(SIDES)],
  ["tblPrExChange", new Set([EXCEPTION])],
]);

const isAllowedChild = (parent: string, name: XmlName): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && (ALLOWED_CHILDREN.get(parent)?.has(name.local) ?? false);

const startsException = (name: XmlName): boolean =>
  MAIN_NAMESPACES.has(name.namespace) && name.local === EXCEPTION;

// Each open element: the name it holds inside a row's exceptions, or null outside them.
type Scan = { open: (string | null)[]; found: boolean };

const onOpening = (scan: Scan, name: XmlName): void => {
  const parent = scan.open.at(-1) ?? null;
  if (parent !== null && !isAllowedChild(parent, name)) scan.found = true;
  scan.open.push(parent !== null || startsException(name) ? name.local : null);
};

// Whether a row's exceptions, which mammoth drops whole, hold anything but those settings.
export const hasUnreadTableException = (part: unknown): boolean => {
  const scan: Scan = { open: [], found: false };
  walkXmlTree(part, {
    onOpen: (name) => onOpening(scan, name),
    onClose: () => void scan.open.pop(),
    onText: (text) => {
      if ((scan.open.at(-1) ?? null) !== null && text.trim() !== "") scan.found = true;
    },
  });
  return scan.found;
};
