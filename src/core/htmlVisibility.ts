// rt and rp hold a ruby reading, and a datalist holds suggestions nobody chose; none is the rule.
export const HIDDEN_TAGS = new Set([
  // A browser hides it, and parse5 keeps its content as raw text, in <head> as well.
  "noframes",
  "script",
  "style",
  "template",
  "noscript",
  "title",
  "rt",
  "rp",
  "datalist",
  // A drawing shows none of these; its <text> is read like any other text.
  "svg:title",
  "svg:desc",
  "svg:metadata",
  "svg:script",
  "svg:style",
]);

export const hides = (name: string, attributes: Record<string, string>): boolean =>
  HIDDEN_TAGS.has(name) || "hidden" in attributes || attributes["aria-hidden"] === "true";
