// Words that make a line lean on the one before it (ただし、…; ☑ 済み), and the marks of a checklist.
export const PREVIOUS_LINE_WORDS = "ただし|但し|なお|この場合";
export const CHECK_MARKS = "☑☐☒■□✓✔";

const DIGIT = "[0-9０-９〇一二三四五六七八九十百千]";

// Any shape a reference word starts with, read with spaces taken out: a relative word with its unit
// (前条, 当項, 各号), a 第 before a number, a number before a unit, a line, a list to come, or a word
// leaning on the line before. One digit before the unit is enough, so a long run of digits is read once.
const REFERENCE_SHAPE = new RegExp(
  [
    `[前次同本当該各][条項号各]|第${DIGIT}|${DIGIT}[条項号]|行目`,
    `次(?:の|に掲げ)|以下の各|${PREVIOUS_LINE_WORDS}|[${CHECK_MARKS}]`,
  ].join("|"),
  "u",
);

export const hasReferenceShape = (text: string): boolean =>
  REFERENCE_SHAPE.test(text.replace(/[\s\u3000]+/gu, ""));
