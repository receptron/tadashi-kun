import { defaultTreeAdapter as tree, parse, type DefaultTreeAdapterTypes } from "parse5";

type Element = DefaultTreeAdapterTypes.Element;
type Node = DefaultTreeAdapterTypes.Node;

export type TreeHandlers = {
  onOpen: (name: string, attributes: Record<string, string>) => void;
  onClose: (name: string) => void;
  onText: (text: string) => void;
};

// Far deeper than any real page, and shallow enough that the walk cannot run out of stack.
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

// Object.fromEntries keeps an attribute named __proto__ as data instead of a prototype.
const attributesOf = (element: Element): Record<string, string> =>
  Object.fromEntries(tree.getAttrList(element).map(({ name, value }) => [name, value]));

const walk = (node: Node, handlers: TreeHandlers, depth: number): void => {
  if (tree.isTextNode(node)) handlers.onText(tree.getTextNodeContent(node));
  if (!tree.isElementNode(node)) return;
  if (depth > MAX_NESTING_DEPTH) throw new Error(NESTING_MESSAGE);
  const name = tree.getTagName(node);
  handlers.onOpen(name, attributesOf(node));
  childrenOf(node).forEach((child) => walk(child, handlers, depth + 1));
  handlers.onClose(name);
};

// Builds the page as a browser does (omitted end tags, tables, svg) and reports it in order.
export const walkHtml = (html: string, handlers: TreeHandlers): void => {
  tree.getChildNodes(parse(html)).forEach((node) => walk(node, handlers, 0));
};
