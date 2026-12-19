import { effectiveValue } from "./wordNumberingKeys.js";
import { MAIN_NAMESPACES, walkXmlTree, type XmlName } from "./wordXmlTree.js";

// A numbering level by what mammoth's output depends on: ordered or not, and its index.
export type NumberingLevel = {
  index: string | undefined;
  ordered: boolean;
  format: string | undefined;
  formatCount: number;
  style: string | undefined;
  styleLinkCount: number;
};
export type AbstractNumbering = {
  id: string | undefined;
  styleLink: string | undefined;
  levels: NumberingLevel[];
};
export type NumberingInstance = {
  id: string | undefined;
  abstractId: string | undefined;
  overrides: NumberingLevel[];
};
export type NumberingModel = { abstracts: AbstractNumbering[]; instances: NumberingInstance[] };

export const EMPTY_NUMBERING: NumberingModel = { abstracts: [], instances: [] };

const BULLET = "bullet";
const ABSTRACT_LEVEL = "abstractNum>lvl";
const OVERRIDE_LEVEL = "num>lvlOverride>lvl";

type OpenLevel = {
  index: string | undefined;
  formats: (string | undefined)[];
  styles: (string | undefined)[];
  into: NumberingLevel[];
};
type Scan = {
  path: string[];
  model: NumberingModel;
  level: OpenLevel | undefined;
  overrideIndex: string | undefined;
};

// Elements outside Word's main namespace are not read, so they never match a path.
const keyOf = (name: XmlName): string => (MAIN_NAMESPACES.has(name.namespace) ? name.local : "");

// The path below the part's root, whatever the root is named.
const pathBelowRoot = (scan: Scan): string => scan.path.slice(1).join(">");

const openDefinition = (scan: Scan, key: string, attributes: Record<string, string>): void => {
  if (key === "abstractNum")
    scan.model.abstracts.push({
      id: effectiveValue(attributes, "abstractNumId"),
      styleLink: undefined,
      levels: [],
    });
  if (key === "num")
    scan.model.instances.push({
      id: effectiveValue(attributes, "numId"),
      abstractId: undefined,
      overrides: [],
    });
};

const startLevel = (scan: Scan, index: string | undefined, into: NumberingLevel[]): void => {
  scan.level = { index, formats: [], styles: [], into };
};

const openInAbstract = (scan: Scan, key: string, attributes: Record<string, string>): void => {
  const abstract = scan.model.abstracts.at(-1);
  if (abstract === undefined) return;
  if (key === "lvl") startLevel(scan, effectiveValue(attributes, "ilvl"), abstract.levels);
  if (key === "numStyleLink") abstract.styleLink ??= effectiveValue(attributes, "val") ?? "";
};

// A level in an override stands at the override's index, which is where Word places it.
const openInInstance = (
  scan: Scan,
  at: string,
  key: string,
  attributes: Record<string, string>,
) => {
  const instance = scan.model.instances.at(-1);
  if (instance === undefined) return;
  if (at === "num" && key === "abstractNumId")
    instance.abstractId ??= effectiveValue(attributes, "val");
  if (at === "num" && key === "lvlOverride")
    scan.overrideIndex = effectiveValue(attributes, "ilvl");
  if (at === "num>lvlOverride" && key === "lvl")
    startLevel(scan, scan.overrideIndex, instance.overrides);
};

const readLevelProperty = (level: OpenLevel, key: string, attributes: Record<string, string>) => {
  if (key === "numFmt") level.formats.push(effectiveValue(attributes, "val"));
  if (key === "pStyle") level.styles.push(effectiveValue(attributes, "val"));
};

const onOpen = (scan: Scan, name: XmlName, attributes: Record<string, string>): void => {
  const key = keyOf(name);
  const at = pathBelowRoot(scan);
  if (scan.path.length === 1) openDefinition(scan, key, attributes);
  if (at === "abstractNum") openInAbstract(scan, key, attributes);
  if (at === "num" || at === "num>lvlOverride") openInInstance(scan, at, key, attributes);
  if ((at === ABSTRACT_LEVEL || at === OVERRIDE_LEVEL) && scan.level !== undefined)
    readLevelProperty(scan.level, key, attributes);
  scan.path.push(key);
};

const onClose = (scan: Scan): void => {
  const at = pathBelowRoot(scan);
  const { level } = scan;
  if ((at === ABSTRACT_LEVEL || at === OVERRIDE_LEVEL) && level !== undefined) {
    level.into.push({
      index: level.index,
      ordered: level.formats[0] !== BULLET,
      format: level.formats[0],
      formatCount: level.formats.length,
      style: level.styles[0],
      styleLinkCount: level.styles.length,
    });
    scan.level = undefined;
  }
  scan.path.pop();
};

// The definitions, instances and levels mammoth or Word could read, in the order written.
export const numberingModel = (numbering: unknown): NumberingModel => {
  const scan: Scan = {
    path: [],
    model: { abstracts: [], instances: [] },
    level: undefined,
    overrideIndex: undefined,
  };
  walkXmlTree(numbering, {
    onOpen: (name, attributes) => onOpen(scan, name, attributes),
    onClose: () => onClose(scan),
    onText: () => undefined,
  });
  return scan.model;
};
