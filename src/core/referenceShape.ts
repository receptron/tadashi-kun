// Words that make a line lean on the one before it (ただし、…; ☑ 済み), and the marks of a checklist.
export const PREVIOUS_LINE_WORDS = "ただし|但し|なお|この場合";
export const CHECK_MARKS = "☑☐☒■□✓✔";

const DIGIT = "[0-9０-９〇一二三四五六七八九十百千]";

// Any shape a reference word starts with, read with spaces taken out: a relative word with its unit
// (前条, 前の条, 当該規定, 各号), a 第 before a number, a number before a unit, a line, a list to come
// (次に定める, 以下のとおり), or a word leaning on the line before.
const REFERENCE_SHAPE = new RegExp(
  [
    `[前次同本当該各]の?[条項号各]|当該規定|第${DIGIT}|${DIGIT}[条項号]|行目`,
    `次(?:の|に)|以下の|${PREVIOUS_LINE_WORDS}|[${CHECK_MARKS}]`,
  ].join("|"),
  "u",
);

export const hasReferenceShape = (text: string): boolean =>
  REFERENCE_SHAPE.test(text.replace(/[\s\u3000]+/gu, ""));
