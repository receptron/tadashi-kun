import { plainPackageList } from "./wordPackageXml.js";

const CONTENT_TYPES_FORM = {
  namespace: "http://schemas.openxmlformats.org/package/2006/content-types",
  root: "Types",
  children: new Map([
    ["Default", new Set(["Extension", "ContentType"])],
    ["Override", new Set(["PartName", "ContentType"])],
  ]),
};

// One mapping as written: the name it covers, folded as Word compares names, and its type.
type Mapping = { key: string; type: string | undefined };
// Every mapping in the content-type list: overrides by part name, defaults by extension.
export type ContentTypes = { overrides: Mapping[]; defaults: Mapping[] };

// Package names compare case-insensitively in ASCII only, so a letter outside it never matches.
const UPPER_ASCII = /[A-Z]/g;
const folded = (value: string | undefined): string =>
  (value ?? "").replace(UPPER_ASCII, (letter) => letter.toLowerCase());

export const plainContentTypes = (tree: unknown): ContentTypes | undefined => {
  const entries = plainPackageList(tree, CONTENT_TYPES_FORM);
  if (entries === undefined) return undefined;
  const of = (kind: string, key: string): Mapping[] =>
    entries
      .filter((entry) => entry.name === kind)
      .map((entry) => ({
        key: folded(entry.attributes.get(key)),
        type: entry.attributes.get("ContentType"),
      }));
  return { overrides: of("Override", "PartName"), defaults: of("Default", "Extension") };
};

const EXTENSION = /\.([^./]+)$/;
const only = (list: Mapping[], key: string): Mapping[] =>
  list.filter((mapping) => mapping.key === key);

// The one content type a part has: its override if any, else its extension's default; undefined
// when there is none, or more than one where the part's type is decided.
export const contentTypeOf = (types: ContentTypes, part: string): string | undefined => {
  const overrides = only(types.overrides, `/${folded(part)}`);
  const extension = EXTENSION.exec(folded(part))?.[1];
  const chosen =
    overrides.length > 0
      ? overrides
      : extension === undefined
        ? []
        : only(types.defaults, extension);
  return chosen.length === 1 ? chosen[0]?.type : undefined;
};
