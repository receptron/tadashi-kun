// mammoth's reader writes every name as "{namespace}local", so a long namespace makes reading each
// name slow; real namespaces are short web addresses.
export const MAX_NAMESPACE_CHARS = 512;
const DECLARATION = /xmlns(?::[^\s=>]*)?\s*=\s*(["'])/g;

// Whether any namespace declared in the XML is longer than real documents use.
export const hasLongNamespace = (xml: string): boolean => {
  const declarations = new RegExp(DECLARATION);
  for (let match = declarations.exec(xml); match !== null; match = declarations.exec(xml)) {
    const start = match.index + match[0].length;
    const closed = xml.indexOf(match[1] ?? '"', start);
    const end = closed === -1 ? xml.length : closed;
    if (end - start > MAX_NAMESPACE_CHARS) return true;
    declarations.lastIndex = end;
  }
  return false;
};
