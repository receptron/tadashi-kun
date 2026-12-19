import { plainPackageList } from "./wordPackageXml.js";

export const PACKAGE_RELATIONSHIPS_NAMESPACE =
  "http://schemas.openxmlformats.org/package/2006/relationships";

// One relationship exactly as written, before its target is joined to a folder.
export type WrittenLink = {
  type: string | undefined;
  mode: string | undefined;
  target: string | undefined;
};

const RELATIONSHIPS_FORM = {
  namespace: PACKAGE_RELATIONSHIPS_NAMESPACE,
  root: "Relationships",
  children: new Map([["Relationship", new Set(["Id", "Type", "Target", "TargetMode"])]]),
};
// A type is compared exactly as written; one a reader might trim is not certain.
const SPACE = /\s/;
// Each link needs its own identifier, written as a plain XML name.
const PLAIN_ID = /^[A-Za-z_][A-Za-z0-9._-]*$/;

const plainIds = (ids: (string | undefined)[]): boolean =>
  ids.every((id) => PLAIN_ID.test(id ?? "")) && new Set(ids).size === ids.length;

// The links of a relationship part written plainly, or undefined when anything is not.
export const plainRelationships = (tree: unknown): WrittenLink[] | undefined => {
  const entries = plainPackageList(tree, RELATIONSHIPS_FORM);
  if (entries !== undefined && !plainIds(entries.map(({ attributes }) => attributes.get("Id"))))
    return undefined;
  const links = entries?.map(({ attributes }) => ({
    type: attributes.get("Type"),
    mode: attributes.get("TargetMode"),
    target: attributes.get("Target"),
  }));
  return links?.some((link) => SPACE.test(link.type ?? "")) ? undefined : links;
};
