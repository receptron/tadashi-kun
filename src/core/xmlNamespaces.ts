// mammoth's reader writes every name as "{namespace}local", so a long namespace makes reading each
// name slow; real namespaces are short web addresses.
export const MAX_NAMESPACE_CHARS = 512;

// Markup that is not a start tag, and where each ends; anything inside is passed over whole.
const SKIPPED = [
  ["<!--", "-->"],
  ["<![CDATA[", "]]>"],
  ["<?", "?>"],
  ["<!", ">"],
  ["</", ">"],
] as const;
// XML separates names with these four characters only; JavaScript's \s would also split a name at
// characters XML allows inside one, such as U+FEFF, and lose the attributes after it.
const TAG_NAME = /<[^ \t\r\n/>"'<]+/y;
const ATTRIBUTE = /[ \t\r\n]*([^ \t\r\n=/>"'<]+)[ \t\r\n]*=[ \t\r\n]*(?:"([^"]*)"|'([^']*)')/y;

const isLongDeclaration = (match: RegExpExecArray): boolean => {
  const [, name = "", doubleQuoted, singleQuoted] = match;
  const value = doubleQuoted ?? singleQuoted ?? "";
  return (name === "xmlns" || name.startsWith("xmlns:")) && value.length > MAX_NAMESPACE_CHARS;
};

// Where the markup at `start` ends, and whether a start tag there declares a long namespace.
const readMarkup = (xml: string, start: number): { end: number; long: boolean } => {
  const skipped = SKIPPED.find(([open]) => xml.startsWith(open, start));
  if (skipped !== undefined) {
    const close = xml.indexOf(skipped[1], start + skipped[0].length);
    return { end: close === -1 ? xml.length : close + skipped[1].length, long: false };
  }
  TAG_NAME.lastIndex = start;
  if (TAG_NAME.exec(xml) === null) return { end: start + 1, long: false };
  ATTRIBUTE.lastIndex = TAG_NAME.lastIndex;
  for (let match = ATTRIBUTE.exec(xml); match !== null; match = ATTRIBUTE.exec(xml)) {
    if (isLongDeclaration(match)) return { end: ATTRIBUTE.lastIndex, long: true };
    TAG_NAME.lastIndex = ATTRIBUTE.lastIndex;
  }
  return { end: TAG_NAME.lastIndex, long: false };
};

// Whether any start tag declares a namespace longer than real documents use; text, comments and
// other markup that only look like a declaration are passed over.
export const hasLongNamespace = (xml: string): boolean => {
  for (let start = xml.indexOf("<"); start !== -1;) {
    const markup = readMarkup(xml, start);
    if (markup.long) return true;
    start = xml.indexOf("<", Math.max(markup.end, start + 1));
  }
  return false;
};
