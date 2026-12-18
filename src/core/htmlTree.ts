import { DocumentProblem } from "./documentProblem.js";
import { defaultTreeAdapter as tree, html, parse, type DefaultTreeAdapterTypes } from "parse5";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

export type TreeHandlers = {
  onOpen: (name: string, attributes: Record<string, string>) => void;
  onClose: (name: string) => void;
  onText: (text: string) => void;
};

export type WalkOptions = {
  // A browser with scripts on shows no <noscript> content; one with scripts off shows it.
  scripting: boolean;
};

// Counted from <html>. Far deeper than any real page, and shallow enough that the walk itself
// cannot run out of stack; it does not bound the work of building the tree.
export const MAX_NESTING_DEPTH = 1000;
export const NESTING_MESSAGE =
  "ページの入れ子が深すぎて読めません。ブラウザで開いて本文をテキストとして保存し直してから使ってください";

const isTemplate = (element: Element): element is DefaultTreeAdapterTypes.Template =>
  "content" in element;

// A template keeps what it holds apart from the page, but its inputs are still in the file.
const childrenOf = (element: Element): Node[] =>
  isTemplate(element)
    ? tree.getChildNodes(tree.getTemplateContent(element))
    : tree.getChildNodes(element);

// SVG and MathML reuse HTML names (td, input, title) for elements that are none of those.
const FOREIGN_PREFIXES = new Map<string, string>([
  [html.NS.SVG, "svg"],
  [html.NS.MATHML, "math"],
]);

// An HTML tag may itself be written <svg:desc>; marking it keeps it apart from a real svg desc.
const htmlName = (tag: string): string => (tag.includes(":") ? `html:${tag}` : tag);

const nameOf = (element: Element): string => {
  const namespace = tree.getNamespaceURI(element);
  const tag = tree.getTagName(element);
  return namespace === html.NS.HTML
    ? htmlName(tag)
    : `${FOREIGN_PREFIXES.get(namespace) ?? "foreign"}:${tag}`;
};

// Object.fromEntries keeps an attribute named __proto__ as data instead of a prototype.
const attributesOf = (element: Element): Record<string, string> =>
  Object.fromEntries(
    tree.getAttrList(element).map(({ name, value, prefix }) => [
      // parse5 gives a bare xmlns an empty prefix.
      prefix === undefined || prefix === "" ? name : `${prefix}:${name}`,
      value,
    ]),
  );

const walk = (node: Node, handlers: TreeHandlers, depth: number): void => {
  if (tree.isTextNode(node)) handlers.onText(tree.getTextNodeContent(node));
  if (!tree.isElementNode(node)) return;
  if (depth > MAX_NESTING_DEPTH) throw new DocumentProblem(NESTING_MESSAGE);
  const name = nameOf(node);
  handlers.onOpen(name, attributesOf(node));
  childrenOf(node).forEach((child) => walk(child, handlers, depth + 1));
  handlers.onClose(name);
};

// Builds the page as a browser does (omitted end tags, tables, svg) and reports it in order.
export const walkHtml = (
  page: string,
  handlers: TreeHandlers,
  options: WalkOptions = { scripting: true },
): void => {
  const document = parse(page, { scriptingEnabled: options.scripting });
  tree.getChildNodes(document).forEach((node) => walk(node, handlers, 0));
};
