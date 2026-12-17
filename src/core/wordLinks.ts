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

// Appends in place: every child here was already rebuilt by joinLinks, so the caller's tree is
// never touched, and a long run of siblings is not copied once per child.
const mergeNeighbours = (children: unknown[]): unknown[] => {
  const merged: unknown[] = [];
  children.forEach((child) => {
    const previous = merged.at(-1);
    if (isLink(previous) && isLink(child) && sameTarget(previous, child)) {
      previous.children.push(...child.children);
    } else {
      merged.push(child);
    }
  });
  return merged;
};

export const joinLinks = (node: unknown): unknown => {
  if (!isNode(node) || !Array.isArray(node.children)) return node;
  const children = node.children.map((child) => linkOutside(joinLinks(child)));
  return { ...node, children: mergeNeighbours(children) };
};
