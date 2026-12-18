const KANJI_DIGITS: Record<string, number> = {
  〇: 0,
  零: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const KANJI_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

// The digit read so far, or null when the next unit counts once (十 alone is ten).
type KanjiRead = { total: number; digit: number | null };
const START: KanjiRead = { total: 0, digit: null };

const kanjiValue = (text: string): number => {
  const read = [...text].reduce<KanjiRead>((sum, character) => {
    const unit = KANJI_UNITS[character];
    if (unit === undefined) return { total: sum.total, digit: KANJI_DIGITS[character] ?? NaN };
    return { total: sum.total + (sum.digit ?? 1) * unit, digit: null };
  }, START);
  return read.total + (read.digit ?? 0);
};

// A number written in digits or in kanji (三, 十二, 三百五), as a string so 「03」 and 「3」 agree;
// anything else is returned as written.
export const numberValue = (text: string): string => {
  if (/^[0-9]+$/.test(text)) return String(Number(text));
  if (text === "") return text;
  const value = kanjiValue(text);
  return Number.isNaN(value) ? text : String(value);
};
