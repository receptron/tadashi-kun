import { isRecord, xmlName } from "./wordXmlTree.js";

const XMLNS = "http://www.w3.org/2000/xmlns/";
const BLANK = /^\s*$/;

// One element of a package list, its attributes as written.
export type PackageEntry = { name: string; attributes: Map<string, string> };

const isElementIn = (node: unknown, namespace: string): node is Record<string, unknown> =>
  isRecord(node) &&
  node.type === "element" &&
  typeof node.name === "string" &&
  xmlName(node.name).namespace === namespace;

const isBlankText = (node: unknown): boolean =>
  isRecord(node) &&
  node.type === "text" &&
  typeof node.value === "string" &&
  BLANK.test(node.value);

const attributesOf = (node: Record<string, unknown>): [string, string][] =>
  isRecord(node.attributes)
    ? Object.entries(node.attributes).flatMap(([key, value]) =>
        typeof value === "string" ? [[key, value]] : [],
      )
    : [];

const isDeclaration = (key: string): boolean => xmlName(key).namespace === XMLNS;

const childrenOf = (node: Record<string, unknown>): unknown[] =>
  Array.isArray(node.children) ? node.children : [];

const localOf = (node: Record<string, unknown>): string =>
  typeof node.name === "string" ? xmlName(node.name).local : "";

// The shape of a package list: its root, and the attributes each kind of child may carry.
export type PackageListForm = {
  namespace: string;
  root: string;
  children: Map<string, Set<string>>;
};

const plainChild = (form: PackageListForm, node: unknown): node is Record<string, unknown> => {
  if (!isElementIn(node, form.namespace)) return false;
  const allowed = form.children.get(localOf(node));
  return (
    allowed !== undefined &&
    attributesOf(node).every(([key]) => allowed.has(key) || isDeclaration(key)) &&
    childrenOf(node).every(isBlankText)
  );
};

// The children of a package list written the one way every reader takes as written: the root
// with declarations only, then only the listed children with their own attributes and blank text,
// and no compatibility markup or other content a reader may process; otherwise nothing is certain.
export const plainPackageList = (
  tree: unknown,
  form: PackageListForm,
): PackageEntry[] | undefined => {
  if (!isElementIn(tree, form.namespace) || localOf(tree) !== form.root) return undefined;
  if (!attributesOf(tree).every(([key]) => isDeclaration(key))) return undefined;
  const children = childrenOf(tree).filter((child) => !isBlankText(child));
  if (!children.every((child) => plainChild(form, child))) return undefined;
  return children
    .filter((child) => plainChild(form, child))
    .map((child) => ({ name: localOf(child), attributes: new Map(attributesOf(child)) }));
};
