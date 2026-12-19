import { plainPackageList } from "./wordPackageXml.js";

const CONTENT_TYPES_FORM = {
  namespace: "http://schemas.openxmlformats.org/package/2006/content-types",
  root: "Types",
  children: new Map([
    ["Default", new Set(["Extension", "ContentType"])],
    ["Override", new Set(["PartName", "ContentType"])],
  ]),
};

// Every name the content-type list maps, folded as Word compares them: overrides by part name,
// defaults by extension; a name mapped more than once is kept so it can be told apart.
export type ContentTypes = { overrides: string[]; defaults: string[] };

const folded = (value: string | undefined): string => (value ?? "").toLowerCase();

export const plainContentTypes = (tree: unknown): ContentTypes | undefined => {
  const entries = plainPackageList(tree, CONTENT_TYPES_FORM);
  if (entries === undefined) return undefined;
  const of = (kind: string, key: string): string[] =>
    entries
      .filter((entry) => entry.name === kind)
      .map((entry) => folded(entry.attributes.get(key)));
  return { overrides: of("Override", "PartName"), defaults: of("Default", "Extension") };
};

const EXTENSION = /\.([^./]+)$/;
const countOf = (list: string[], value: string): number =>
  list.filter((item) => item === value).length;

// Whether a part has exactly one content type: one override, or else one default for its extension.
export const hasOneContentType = (types: ContentTypes, part: string): boolean => {
  const overrides = countOf(types.overrides, `/${folded(part)}`);
  if (overrides > 0) return overrides === 1;
  const extension = EXTENSION.exec(folded(part))?.[1];
  return extension !== undefined && countOf(types.defaults, extension) === 1;
};
