import { MAIN_NAMESPACES, walkXmlTree, type XmlName } from "./wordXmlTree.js";

// What mammoth reads past without making an element of it; anything else between rows or cells
// makes it give up on that table's vertical merges.
const READ_PAST = new Set([
  "annotationRef",
  "bookmarkEnd",
  "sectPr",
  "proofErr",
  "lastRenderedPageBreak",
  "commentRangeStart",
  "commentRangeEnd",
  "del",
  "footnoteRef",
  "endnoteRef",
  "moveFrom",
  "pPr",
  "rPr",
  "tblPr",
  "tblGrid",
  "trPr",
  "tcPr",
]);
const EXPECTED_CHILD: Record<string, string> = { tbl: "tr", tr: "tc" };

type TableFacts = { interrupted: boolean; merges: boolean };
type MergeScan = { frames: string[]; tables: TableFacts[]; found: boolean };

const localOf = (name: XmlName): string => (MAIN_NAMESPACES.has(name.namespace) ? name.local : "");

const onOpen = (scan: MergeScan, local: string): void => {
  const expected = EXPECTED_CHILD[scan.frames.at(-1) ?? ""];
  const table = scan.tables.at(-1);
  if (table !== undefined && expected !== undefined && local !== expected && !READ_PAST.has(local))
    table.interrupted = true;
  if (table !== undefined && local === "vMerge") table.merges = true;
  if (local === "tbl") scan.tables.push({ interrupted: false, merges: false });
  scan.frames.push(local);
};

const onClose = (scan: MergeScan): void => {
  if (scan.frames.pop() !== "tbl") return;
  const table = scan.tables.pop();
  if (table?.interrupted === true && table.merges) scan.found = true;
};

// Whether a Word part has a table with vertically merged cells that mammoth will read unmerged.
export const losesRowMerges = (part: unknown): boolean => {
  const scan: MergeScan = { frames: [], tables: [], found: false };
  walkXmlTree(part, {
    onOpen: (name) => onOpen(scan, localOf(name)),
    onClose: () => onClose(scan),
    onText: () => undefined,
  });
  return scan.found;
};
