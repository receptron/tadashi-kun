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

// A reference word cut where a break may fall has a piece on each side of the cut, so the cut is
// doubted when a character beside it is one a reference word is built from (前/の条, 当該/規定,
// 以下/のとおり, 第1条の/2), or a word runs across it (ただ/し). Listing characters rather than words
// fails closed on a word nobody listed; a word wholly on one line is read with that line.
const PIECE_BESIDE_CUT = new RegExp(`[前次同本当該各第条項号行以下但${CHECK_MARKS}]`, "u");
// A number ending the line before a cut may be the start of a longer one (第1条の1\n2に該当する者);
// one opening the next line is caught with the words before it (第1条の\n2) or starts its own words.
const NUMBER_BEFORE_CUT = new RegExp(`${DIGIT}`, "u");
const CUT_WINDOW = 3;

const squeezed = (text: string): string[] => Array.from(text.replace(/[\s\u3000]+/gu, ""));

export const mayCutReference = (before: string, after: string): boolean => {
  const tail = squeezed(before).slice(-CUT_WINDOW);
  const head = squeezed(after).slice(0, CUT_WINDOW);
  const last = tail.at(-1) ?? "";
  const first = head[0] ?? "";
  return (
    PIECE_BESIDE_CUT.test(last) ||
    NUMBER_BEFORE_CUT.test(last) ||
    PIECE_BESIDE_CUT.test(first) ||
    hasReferenceShape([...tail, ...head].join(""))
  );
};

export const hasReferenceShape = (text: string): boolean =>
  REFERENCE_SHAPE.test(text.replace(/[\s\u3000]+/gu, ""));
