// Reading holds a node per element, so memory follows the element count, not the bytes.
export const MAX_PART_ELEMENTS = 300_000;

// An end tag, a comment, a declaration or an instruction opens no element.
const OPENS_NO_ELEMENT = new Set(["/", "!", "?", ""]);

// Whether the text has more start tags than `max`; it stops counting once past it.
export const hasMoreElementsThan = (xml: string, max: number): boolean => {
  const seen = { elements: 0 };
  for (let at = xml.indexOf("<"); at !== -1; at = xml.indexOf("<", at + 1)) {
    if (!OPENS_NO_ELEMENT.has(xml.charAt(at + 1))) seen.elements += 1;
    if (seen.elements > max) return true;
  }
  return false;
};
