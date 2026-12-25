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

// A reference word cut where a break may fall starts before the cut and goes on after it, so the cut
// is doubted when a character a reference word is built from sits a few characters before it
// (前の/規定, 前段の規/定, 当該/規定) or right after it (前/の条 is caught either way; 第1条の/2), a
// number ends the line before it (第1条の1/2に該当する者), or a listed word runs across it (ただ/し,
// 以下の/とおり). Characters rather than words catch a word nobody listed, but only when a piece of
// it lies that close to the cut.
const REFERENCE_CHARACTER = new RegExp(`[前次同本当該各第条項号行以下但${CHECK_MARKS}]`, "u");
const NUMBER = new RegExp(`${DIGIT}`, "u");
const CUT_WINDOW = 4;

const squeezed = (text: string): string[] => Array.from(text.replace(/[\s\u3000]+/gu, ""));

export const mayCutReference = (before: string, after: string): boolean => {
  const tail = squeezed(before).slice(-CUT_WINDOW);
  const head = squeezed(after).slice(0, CUT_WINDOW);
  return (
    tail.some((piece) => REFERENCE_CHARACTER.test(piece)) ||
    REFERENCE_CHARACTER.test(head[0] ?? "") ||
    NUMBER.test(tail.at(-1) ?? "") ||
    hasReferenceShape([...tail, ...head].join(""))
  );
};

export const hasReferenceShape = (text: string): boolean =>
  REFERENCE_SHAPE.test(text.replace(/[\s\u3000]+/gu, ""));
