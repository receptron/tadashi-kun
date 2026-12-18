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

// Every value a style's attributes could hold: mammoth keeps the last of two namespaces' values
// and other readers may keep the first, so each of them counts.
type StyleEntry = {
  ids: string[];
  types: string[];
  isDefault: boolean;
  parents: string[];
  script: boolean;
};

const STYLE = new Set(["style"]);
const BASED_ON = new Set(["basedOn"]);
const OFF = new Set(["0", "false", "off"]);

const valuesOf = (attributes: Record<string, string>, local: string): string[] =>
  attributeValues(attributes, local, MAIN_NAMESPACES);

const entryOf = (attributes: Record<string, string>): StyleEntry => ({
  ids: valuesOf(attributes, "styleId"),
  types: valuesOf(attributes, "type"),
  isDefault: valuesOf(attributes, "default").some((flag) => !OFF.has(flag)),
  parents: [],
  script: false,
});

type StylesScan = {
  open: XmlName[];
  current: StyleEntry | null;
  entries: StyleEntry[];
  loose: boolean;
};

// A base named anywhere inside a style counts, so a wrapper Word reads into cannot hide one.
const onStylesOpen = (scan: StylesScan, name: XmlName, attributes: Record<string, string>) => {
  if (scan.open.length === 1 && isMainElement(name, STYLE)) {
    scan.current = entryOf(attributes);
    scan.entries.push(scan.current);
  } else if (scan.current !== null && isMainElement(name, BASED_ON))
    scan.current.parents.push(...valuesOf(attributes, "val"));
  if (isScriptSetting(name, attributes)) {
    if (scan.current === null) scan.loose = true;
    else scan.current.script = true;
  }
  scan.open.push(name);
};

const isNarrow = (entry: StyleEntry): boolean =>
  entry.types.length > 0 &&
  entry.types.every((type) => type === "character") &&
  !entry.isDefault &&
  entry.ids.length > 0 &&
  entry.ids.every((id) => id !== "");

// Styles with a script and every style whose chain of bases reaches one, each visited once.
const reachingScript = (entries: StyleEntry[]): Set<StyleEntry> => {
  const children = new Map<string, StyleEntry[]>();
  entries.forEach((entry) =>
    entry.parents.forEach((parent) =>
      children.set(parent, [...(children.get(parent) ?? []), entry]),
    ),
  );
  const reached = new Set(entries.filter((entry) => entry.script));
  // A Set's forEach also visits what is added while it runs, so this walks every descendant once.
  reached.forEach((entry) =>
    entry.ids.flatMap((id) => children.get(id) ?? []).forEach((child) => reached.add(child)),
  );
  return reached;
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
  const reached = [...reachingScript(scan.entries)];
  return {
    everywhere: scan.loose || reached.some((entry) => !isNarrow(entry)),
    characterStyles: [...new Set(reached.flatMap((entry) => entry.ids))],
  };
};

// A note's reference mark is drawn by mammoth as a link, so a script on it changes no text.
const NOTE_MARKS = new Set(["footnoteReference", "endnoteReference", "footnoteRef", "endnoteRef"]);
const RUN = new Set(["r"]);
const RUN_PROPERTIES = new Set(["rPr"]);
const RUN_STYLE = new Set(["rStyle"]);

type RunFrame = { name: XmlName; styles: string[]; carries: boolean };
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
  const named = valuesOf(attributes, "val");
  if (run !== undefined) run.styles.push(...named);
  else if (isMainElement(name, RUN_STYLE)) named.forEach((id) => scan.styles.add(id));
  if (parent !== undefined && isMainElement(parent.name, RUN))
    parent.carries ||= !isMainElement(name, RUN_PROPERTIES) && !isMainElement(name, NOTE_MARKS);
  scan.open.push({ name, styles: [], carries: false });
};

const onStoryClose = (scan: StoryScan): void => {
  const frame = scan.open.pop();
  if (frame?.carries === true) frame.styles.forEach((id) => scan.styles.add(id));
};

// The character styles named by anything but a run that holds only a note's reference mark.
export const stylesReachingText = (story: unknown): string[] => {
  const scan: StoryScan = { open: [], styles: new Set() };
  walkXmlTree(story, {
    onOpen: (name, attributes) => onStoryOpen(scan, name, attributes),
    onClose: () => onStoryClose(scan),
    onText: () => undefined,
  });
  return [...scan.styles];
};
