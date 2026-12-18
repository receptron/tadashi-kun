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
  open: (StyleEntry | null)[];
  entries: StyleEntry[];
  loose: boolean;
};

// A style or a base counts wherever it sits, so a wrapper Word reads into cannot hide either.
const onStylesOpen = (scan: StylesScan, name: XmlName, attributes: Record<string, string>) => {
  const opened = isMainElement(name, STYLE) ? entryOf(attributes) : null;
  if (opened !== null) scan.entries.push(opened);
  const current = opened ?? scan.open.at(-1) ?? null;
  if (current !== null && isMainElement(name, BASED_ON))
    current.parents.push(...valuesOf(attributes, "val"));
  if (isScriptSetting(name, attributes)) {
    if (current === null) scan.loose = true;
    else current.script = true;
  }
  scan.open.push(current);
};

// Word ignores a longer style id, and XML can spell whitespace or a control character in a value
// more than one way, so only an id free of both is matched by its spelling.
const MAX_STYLE_ID_LENGTH = 253;
const PLAIN_ID = new RegExp(`^[^\\s\\p{C}\\u0085\\u2028\\u2029]{1,${MAX_STYLE_ID_LENGTH}}$`, "u");
export const isPlainStyleId = (id: string): boolean => PLAIN_ID.test(id);

const isNarrow = (entry: StyleEntry): boolean =>
  entry.types.length > 0 &&
  entry.types.every((type) => type === "character") &&
  !entry.isDefault &&
  entry.ids.length > 0 &&
  entry.ids.every(isPlainStyleId);

// Styles with a script and every style whose chain of bases reaches one, each visited once.
const reachingScript = (entries: StyleEntry[]): Set<StyleEntry> => {
  const children = new Map<string, StyleEntry[]>();
  entries.forEach((entry) =>
    entry.parents.forEach((parent) => {
      const siblings = children.get(parent);
      if (siblings === undefined) children.set(parent, [entry]);
      else siblings.push(entry);
    }),
  );
  const reached = new Set(entries.filter((entry) => entry.script));
  // A Set's forEach also visits what is added while it runs, so this walks every descendant once;
  // each id's children are taken once, however many styles share the id.
  const takeChildren = (id: string): StyleEntry[] => {
    const found = children.get(id) ?? [];
    children.delete(id);
    return found;
  };
  reached.forEach((entry) =>
    entry.ids.forEach((id) => takeChildren(id).forEach((child) => reached.add(child))),
  );
  return reached;
};

export const styleScripts = (styles: unknown): StyleScripts => {
  const scan: StylesScan = { open: [], entries: [], loose: false };
  walkXmlTree(styles, {
    onOpen: (name, attributes) => onStylesOpen(scan, name, attributes),
    onClose: () => {
      scan.open.pop();
    },
    onText: () => undefined,
  });
  const reached = [...reachingScript(scan.entries)];
  const oddBase = scan.entries.some((entry) => !entry.parents.every(isPlainStyleId));
  return {
    everywhere:
      scan.loose || reached.some((entry) => !isNarrow(entry)) || (oddBase && reached.length > 0),
    characterStyles: [...new Set(reached.flatMap((entry) => entry.ids))],
  };
};

// mammoth writes a note's reference as its own superscript number and never applies a style's
// script, so a style on a run holding only that mark changes no text.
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

// A run naming an id that cannot be matched by its spelling might name any scripted style.
export const scriptReachesText = (scriptedStyles: string[], textStyles: string[]): boolean => {
  const scripted = new Set(scriptedStyles);
  return textStyles.some((id) => scripted.has(id) || (!isPlainStyleId(id) && scripted.size > 0));
};
