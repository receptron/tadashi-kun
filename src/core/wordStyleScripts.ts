import {
  attributeValues,
  isMainElement,
  MAIN_NAMESPACES,
  walkXmlTree,
  type XmlName,
} from "./wordXmlTree.js";
import { isScriptSetting } from "./wordStyles.js";

// Where a style's superscript or subscript can reach. A character style reaches only the runs
// that name it (or a style based on it); anything else is treated as reaching every run.
export type StyleScripts = { everywhere: boolean; characterStyles: string[] };

type StyleEntry = {
  id: string;
  type: string;
  isDefault: boolean;
  basedOn: string;
  script: boolean;
};

const STYLE = new Set(["style"]);
const BASED_ON = new Set(["basedOn"]);
const OFF = new Set(["0", "false", "off"]);

const firstValue = (attributes: Record<string, string>, local: string): string =>
  attributeValues(attributes, local, MAIN_NAMESPACES)[0] ?? "";

const entryOf = (attributes: Record<string, string>): StyleEntry => {
  const flag = attributeValues(attributes, "default", MAIN_NAMESPACES)[0];
  return {
    id: firstValue(attributes, "styleId"),
    type: firstValue(attributes, "type"),
    isDefault: flag !== undefined && !OFF.has(flag),
    basedOn: "",
    script: false,
  };
};

type StylesScan = {
  open: XmlName[];
  current: StyleEntry | null;
  entries: StyleEntry[];
  loose: boolean;
};

const onStylesOpen = (scan: StylesScan, name: XmlName, attributes: Record<string, string>) => {
  if (scan.open.length === 1 && isMainElement(name, STYLE)) {
    scan.current = entryOf(attributes);
    scan.entries.push(scan.current);
  } else if (scan.open.length === 2 && scan.current !== null && isMainElement(name, BASED_ON))
    scan.current.basedOn = firstValue(attributes, "val");
  if (isScriptSetting(name, attributes)) {
    if (scan.current === null) scan.loose = true;
    else scan.current.script = true;
  }
  scan.open.push(name);
};

const isNarrow = (entry: StyleEntry): boolean =>
  entry.type === "character" && !entry.isDefault && entry.id !== "";

// Character styles whose chain of styles they are based on reaches one with a script.
const reachingScript = (entries: StyleEntry[]): string[] => {
  const character = entries.filter(isNarrow);
  const reaches = (entry: StyleEntry, seen: Set<string>): boolean =>
    entry.script ||
    (!seen.has(entry.id) &&
      character
        .filter((base) => base.id === entry.basedOn)
        .some((base) => reaches(base, new Set([...seen, entry.id]))));
  return [...new Set(character.filter((entry) => reaches(entry, new Set())).map(({ id }) => id))];
};

export const styleScripts = (styles: unknown): StyleScripts => {
  const scan: StylesScan = { open: [], current: null, entries: [], loose: false };
  walkXmlTree(styles, {
    onOpen: (name, attributes) => onStylesOpen(scan, name, attributes),
    onClose: () => {
      scan.open.pop();
      if (scan.open.length === 1) scan.current = null;
    },
    onText: () => undefined,
  });
  const broad = scan.entries.some((entry) => entry.script && !isNarrow(entry));
  return { everywhere: scan.loose || broad, characterStyles: reachingScript(scan.entries) };
};

// A note's reference mark is drawn by mammoth as a link, so a script on it changes no text.
const NOTE_MARKS = new Set(["footnoteReference", "endnoteReference", "footnoteRef", "endnoteRef"]);
const RUN = new Set(["r"]);
const RUN_PROPERTIES = new Set(["rPr"]);
const RUN_STYLE = new Set(["rStyle"]);

type RunFrame = { name: XmlName; style: string | null; carries: boolean };
type StoryScan = { open: RunFrame[]; styles: Set<string> };

// The run a style sits in when it is the run's own style, written in its properties.
const runStyledBy = (open: RunFrame[], name: XmlName): RunFrame | undefined => {
  const [properties, run] = [open.at(-1), open.at(-2)];
  if (!isMainElement(name, RUN_STYLE) || properties === undefined || run === undefined)
    return undefined;
  const placed = isMainElement(properties.name, RUN_PROPERTIES) && isMainElement(run.name, RUN);
  return placed ? run : undefined;
};

const onStoryOpen = (scan: StoryScan, name: XmlName, attributes: Record<string, string>) => {
  const parent = scan.open.at(-1);
  const run = runStyledBy(scan.open, name);
  if (run !== undefined) run.style = firstValue(attributes, "val");
  else if (isMainElement(name, RUN_STYLE)) scan.styles.add(firstValue(attributes, "val"));
  if (parent !== undefined && isMainElement(parent.name, RUN))
    parent.carries ||= !isMainElement(name, RUN_PROPERTIES) && !isMainElement(name, NOTE_MARKS);
  scan.open.push({ name, style: null, carries: false });
};

const onStoryClose = (scan: StoryScan): void => {
  const frame = scan.open.pop();
  if (frame?.style !== null && frame?.style !== undefined && frame.carries)
    scan.styles.add(frame.style);
};

// The character styles named by anything but a run that holds only a note's reference mark.
export const stylesReachingText = (story: unknown): string[] => {
  const scan: StoryScan = { open: [], styles: new Set() };
  walkXmlTree(story, {
    onOpen: (name, attributes) => onStoryOpen(scan, name, attributes),
    onClose: () => onStoryClose(scan),
    onText: (text) => {
      const parent = scan.open.at(-1);
      if (parent !== undefined && isMainElement(parent.name, RUN) && text.trim() !== "")
        parent.carries = true;
    },
  });
  return [...scan.styles];
};
