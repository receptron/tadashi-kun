// rt and rp hold a ruby reading, and a datalist holds suggestions nobody chose; none is the rule.
export const HIDDEN_TAGS = new Set([
  "script",
  "style",
  "template",
  "noscript",
  "title",
  "rt",
  "rp",
  "datalist",
]);

export const hides = (name: string, attributes: Record<string, string>): boolean =>
  HIDDEN_TAGS.has(name) || "hidden" in attributes || attributes["aria-hidden"] === "true";
