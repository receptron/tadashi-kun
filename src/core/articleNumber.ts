const KANJI_DIGITS = "〇一二三四五六七八九";
const FULL_WIDTH_ZERO = 0xff10;
const TEN = 10;
const HUNDRED = 100;
const THOUSAND = 1000;

type Kanji = { total: number; digit: number };

const addKanji = ({ total, digit }: Kanji, char: string): Kanji => {
  if (char === "十") return { total: total + (digit || 1) * TEN, digit: 0 };
  if (char === "百") return { total: total + (digit || 1) * HUNDRED, digit: 0 };
  if (char === "千") return { total: total + (digit || 1) * THOUSAND, digit: 0 };
  return { total, digit: KANJI_DIGITS.indexOf(char) };
};

const toHalfWidth = (text: string): string =>
  text.replace(/[０-９]/g, (char) => String(char.charCodeAt(0) - FULL_WIDTH_ZERO));

export const articleNumber = (written: string): number => {
  const digits = toHalfWidth(written);
  if (/^[0-9]+$/.test(digits)) return Number(digits);
  // 一〇 is written digit by digit, as 10.
  if (/^[〇一二三四五六七八九]{2,}$/u.test(digits)) {
    return Number([...digits].map((char) => KANJI_DIGITS.indexOf(char)).join(""));
  }
  const read = [...digits].reduce(addKanji, { total: 0, digit: 0 });
  return read.total + read.digit;
};
