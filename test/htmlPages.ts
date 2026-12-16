// Random page fragments, each written twice: with every end tag, and with the end tags the HTML
// rules let a writer leave out. Elements sit where the parser keeps them in place, so both
// writings build the same tree; that, not full validity, is the guarantee (a heading may sit in
// a <th>, a leading <script> goes to <head>, rows may differ in width).

export type PageNode = { tag: string; attributes: string; children: PageNode[] } | { text: string };

type Random = () => number;

const pick = <T>(random: Random, items: readonly T[]): T =>
  items[Math.floor(random() * items.length)];

const WORDS = ["a", "bc", "1", "x y", " z ", "&amp;", "&lt;b", "＝", "全角"];
const PRE_WORDS = ["a\n b", "\n", "  c  ", "d"];
const ATTRIBUTES = ["", "", "", " hidden", ' aria-hidden="true"', ' class="k"'];
const INPUTS = ['<input type="text">', '<input value="v">', '<input type="checkbox" checked>'];
const MAX_CHILDREN = 4;
const MAX_DEPTH = 4;

const text = (random: Random, words: readonly string[] = WORDS): PageNode => ({
  text: pick(random, words),
});
const element = (tag: string, attributes: string, children: PageNode[]): PageNode => ({
  tag,
  attributes,
  children,
});

const many = (random: Random, make: () => PageNode, least = 0): PageNode[] =>
  Array.from({ length: least + Math.floor(random() * MAX_CHILDREN) }, make);

const phrasing = (random: Random, depth: number): PageNode => {
  const choice = depth >= MAX_DEPTH ? 0 : Math.floor(random() * 6);
  if (choice <= 1) return text(random);
  if (choice === 2) return element("br", "", []);
  if (choice === 3) return { text: pick(random, INPUTS) };
  const tag = pick(random, ["span", "b", "sup", "sub"]);
  return element(
    tag,
    pick(random, ATTRIBUTES),
    many(random, () => phrasing(random, depth + 1)),
  );
};

const cells = (random: Random, depth: number): PageNode[] =>
  many(
    random,
    () => element(pick(random, ["td", "th"]), pick(random, ATTRIBUTES), flows(random, depth + 1)),
    1,
  );

const table = (random: Random, depth: number): PageNode => {
  const rows = many(random, () => element("tr", pick(random, ATTRIBUTES), cells(random, depth)), 1);
  return element("table", "", [element("tbody", "", rows)]);
};

const list = (random: Random, depth: number): PageNode =>
  element(
    "ul",
    "",
    many(random, () => element("li", pick(random, ATTRIBUTES), flows(random, depth + 1)), 1),
  );

const leaf = (random: Random, depth: number): PageNode => {
  const choice = Math.floor(random() * 5);
  if (choice === 0)
    return element(
      "pre",
      "",
      many(random, () => text(random, PRE_WORDS)),
    );
  if (choice === 1) return element("script", "", [{ text: "var a = 1;" }]);
  if (choice === 2) return element("template", "", [{ text: pick(random, INPUTS) }, text(random)]);
  const tag = pick(random, ["p", "h1"]);
  return element(
    tag,
    pick(random, ATTRIBUTES),
    many(random, () => phrasing(random, depth + 1)),
  );
};

const flow = (random: Random, depth: number): PageNode => {
  const choice = depth >= MAX_DEPTH ? 4 + Math.floor(random() * 2) : Math.floor(random() * 6);
  if (choice === 0) return table(random, depth);
  if (choice === 1) return list(random, depth);
  if (choice === 2) return element("div", pick(random, ATTRIBUTES), flows(random, depth + 1));
  if (choice === 3) return leaf(random, depth);
  return choice === 4 ? leaf(random, depth) : phrasing(random, depth);
};

const flows = (random: Random, depth: number): PageNode[] =>
  many(random, () => flow(random, depth));

export const randomPage = (random: Random): PageNode[] => flows(random, 0);

// A writer may leave these out: the next cell, row or item, or the end of the parent, ends them.
const ALWAYS_OMITTABLE = new Set(["td", "th", "tr", "li", "tbody"]);
// Not <table>: without <!doctype html> a browser nests the table in the open paragraph.
const ENDS_A_PARAGRAPH = new Set(["div", "p", "ul", "pre", "h1"]);

const isElement = (node: PageNode): node is Extract<PageNode, { tag: string }> => "tag" in node;

const omitsEnd = (node: PageNode, next: PageNode | undefined): boolean => {
  if (!isElement(node)) return false;
  if (ALWAYS_OMITTABLE.has(node.tag)) return true;
  if (node.tag !== "p") return false;
  return next === undefined || (isElement(next) && ENDS_A_PARAGRAPH.has(next.tag));
};

const VOID_TAGS = new Set(["br"]);

const write = (nodes: PageNode[], omit: boolean): string =>
  nodes
    .map((node, index) => {
      if (!isElement(node)) return node.text;
      const start = `<${node.tag}${node.attributes}>`;
      if (VOID_TAGS.has(node.tag)) return start;
      const end = omit && omitsEnd(node, nodes[index + 1]) ? "" : `</${node.tag}>`;
      return `${start}${write(node.children, omit)}${end}`;
    })
    .join("");

export const pageWithEveryEnd = (page: PageNode[]): string => write(page, false);
export const pageWithOmittedEnds = (page: PageNode[]): string => write(page, true);
