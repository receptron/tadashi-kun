// mammoth reads a checkbox as ticked unless its value is exactly "false" or "0", but Word may
// also write "off" (in any letter case); written as "0" it reads as the unticked box it is.
const CHECKBOX_BLOCK = /<(w:checkBox|w14:checkbox)\b[\s\S]*?<\/\1>/g;
const UNTICKED_VALUE = /(\b(?:w|w14):val\s*=\s*)(["'])(?:off|false)\2/gi;

export const normalizeCheckboxValues = (documentXml: string): string =>
  documentXml.replace(CHECKBOX_BLOCK, (block) => block.replace(UNTICKED_VALUE, "$1$20$2"));
