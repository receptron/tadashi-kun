import { mainValue } from "./wordTableStyles.js";
import { MAIN_NAMESPACES, walkXmlTree, type XmlName } from "./wordXmlTree.js";

// What a Word part's tables say about merges and position, read as mammoth and Word read it.
export type TableFacts = {
  // A vertical merge in force anywhere; mammoth does not say which table it gave up merging.
  mergesRows: boolean;
  // A merge continuing into the first row of a table right after another: Word may join the
  // two tables and carry it on, while mammoth starts every table afresh.
  continuesAcrossTables: boolean;
  // One letter per table in document order: "f" for one placed at a set position on the page,
  // which Word never joins to its neighbour.
  floating: string;
};

// A property kept only as tracked history (tcPrChange and the like) is not in force.
const HISTORY_NAME = /PrChange$/;
// Word joins two tables with only bookmarks between them.
const READ_PAST = new Set(["bookmarkStart", "bookmarkEnd"]);

type Frame = {
  local: string;
  history: boolean;
  last: string | null;
  afterTable: boolean;
  deleted: boolean;
  liveRows: number;
  rowNumber: number;
  floatIndex: number;
};
type Scan = { frames: Frame[]; floats: string[]; facts: TableFacts };

const localOf = (name: XmlName): string => (MAIN_NAMESPACES.has(name.namespace) ? name.local : "");

const valueOf = (attributes: Record<string, string>): string | undefined =>
  mainValue(attributes, "val");

const nearest = (scan: Scan, local: string): Frame | undefined =>
  scan.frames.filter((frame) => frame.local === local).at(-1);

const newFrame = (scan: Scan, local: string, parent: Frame | undefined): Frame => ({
  local,
  history: parent?.history === true || HISTORY_NAME.test(local),
  last: null,
  afterTable: local === "tbl" && parent?.last === "tbl",
  deleted: false,
  liveRows: 0,
  rowNumber: 0,
  floatIndex: local === "tbl" ? scan.floats.push("-") - 1 : -1,
});

const onMerge = (scan: Scan, attributes: Record<string, string>): void => {
  const row = nearest(scan, "tr");
  if (row === undefined || row.deleted) return;
  scan.facts.mergesRows = true;
  const value = valueOf(attributes);
  const continues = value === undefined || value === "continue";
  if (continues && row.rowNumber === 1 && nearest(scan, "tbl")?.afterTable === true)
    scan.facts.continuesAcrossTables = true;
};

const onOpenLive = (scan: Scan, frame: Frame, attributes: Record<string, string>): void => {
  const [grandparent, parent] = scan.frames.slice(-3, -1);
  if (frame.local === "del" && parent?.local === "trPr" && grandparent !== undefined)
    grandparent.deleted = true;
  if (frame.local === "tc" && parent?.local === "tr" && grandparent?.local === "tbl") {
    if (parent.rowNumber === 0 && !parent.deleted) parent.rowNumber = grandparent.liveRows += 1;
  }
  if (frame.local === "tblpPr" && parent?.local === "tblPr" && grandparent?.local === "tbl")
    scan.floats[grandparent.floatIndex] = "f";
  if (frame.local === "vMerge") onMerge(scan, attributes);
};

const onOpen = (scan: Scan, name: XmlName, attributes: Record<string, string>): void => {
  const local = localOf(name);
  const parent = scan.frames.at(-1);
  const frame = newFrame(scan, local, parent);
  if (parent !== undefined && !READ_PAST.has(local)) parent.last = local;
  scan.frames.push(frame);
  if (!frame.history) onOpenLive(scan, frame, attributes);
};

export const scanTables = (part: unknown): TableFacts => {
  const scan: Scan = {
    frames: [],
    floats: [],
    facts: { mergesRows: false, continuesAcrossTables: false, floating: "" },
  };
  walkXmlTree(part, {
    onOpen: (name, attributes) => onOpen(scan, name, attributes),
    onClose: () => void scan.frames.pop(),
    onText: () => undefined,
  });
  return { ...scan.facts, floating: scan.floats.join("") };
};
