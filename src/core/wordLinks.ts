// mammoth wraps each run of a Word field link in a link of its own, so splitting the shown text
// into runs, as bolding part of it does, would read as more links. For the layout, a run holding
// only a link is turned inside out, and neighbouring links to the same place become one.
type WordNode = { type: string; children?: unknown[] };
type Link = WordNode & {
  children: unknown[];
  href?: unknown;
  anchor?: unknown;
  targetFrame?: unknown;
};

const isNode = (value: unknown): value is WordNode & Record<string, unknown> =>
  typeof value === "object" && value !== null && "type" in value && typeof value.type === "string";

const isLink = (value: unknown): value is Link =>
  isNode(value) && value.type === "hyperlink" && Array.isArray(value.children);

const sameTarget = (a: Link, b: Link): boolean =>
  a.href === b.href && a.anchor === b.anchor && a.targetFrame === b.targetFrame;

const linkOutside = (node: unknown): unknown => {
  if (!isNode(node) || node.type !== "run" || !Array.isArray(node.children)) return node;
  const [only] = node.children;
  if (node.children.length !== 1 || !isLink(only)) return node;
  return { ...only, children: [{ ...node, children: only.children }] };
};

const mergeNeighbours = (merged: unknown[], child: unknown): unknown[] => {
  const previous = merged.at(-1);
  if (!isLink(previous) || !isLink(child) || !sameTarget(previous, child))
    return [...merged, child];
  return [
    ...merged.slice(0, -1),
    { ...previous, children: [...previous.children, ...child.children] },
  ];
};

export const joinLinks = (node: unknown): unknown => {
  if (!isNode(node) || !Array.isArray(node.children)) return node;
  const children = node.children.map((child) => linkOutside(joinLinks(child)));
  return { ...node, children: children.reduce<unknown[]>(mergeNeighbours, []) };
};
