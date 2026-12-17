// The markup that can hold "<![CDATA[" without starting a CDATA section, and where each ends.
const MARKUP_ENDS = new Map([
  ["<!--", "-->"],
  ["<?", "?>"],
]);
const MARKUP_START = /<!--|<\?|<!\[CDATA\[/g;

// Whether the XML holds a CDATA section, outside comments and processing instructions.
export const hasCdataSection = (xml: string): boolean => {
  const starts = new RegExp(MARKUP_START);
  for (let match = starts.exec(xml); match !== null; match = starts.exec(xml)) {
    const end = MARKUP_ENDS.get(match[0]);
    if (end === undefined) return true;
    const closed = xml.indexOf(end, match.index + match[0].length);
    if (closed === -1) return false;
    starts.lastIndex = closed + end.length;
  }
  return false;
};
