// The digits of a number in kanji, including the forms older laws use (壱, 參).
const KANJI_DIGITS: Record<string, number> = {
  〇: 0,
  零: 0,
  一: 1,
  壱: 1,
  壹: 1,
  二: 2,
  弐: 2,
  貳: 2,
  三: 3,
  参: 3,
  參: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const SMALL_UNITS: Record<string, number> = { 十: 10, 拾: 10, 百: 100, 千: 1000 };
const LARGE_UNITS: Record<string, number> = { 万: 10_000, 億: 100_000_000 };
const CIRCLED_ONE = 0x2460;
const CIRCLED_TWENTY = 0x2473;
const SPACES = /[\s\u3000]/g;

const digitOf = (character: string): number | undefined =>
  /^[0-9]$/.test(character) ? Number(character) : KANJI_DIGITS[character];

// 一二 and 1二 are digit by digit, kept as a string so a long number keeps every digit.
const digitByDigit = (characters: string[]): string | null => {
  const digits = characters.map(digitOf);
  if (digits.some((digit) => digit === undefined)) return null;
  return digits.join("").replace(/^0+(?=[0-9])/, "");
};

// The coefficient read so far, or null when the next unit counts once (十 alone is ten). Big
// integers, so 一億二千万 and longer keep every digit; 12万 reads its coefficient whole.
// A section is null until a digit or a small unit is read, so 0千万 is zero and 万 alone is one 万.
type UnitRead = { total: bigint; section: bigint | null; coefficient: bigint | null };
const START: UnitRead = { total: 0n, section: null, coefficient: null };
const TEN = 10n;

const readUnit = (sum: UnitRead, character: string): UnitRead => {
  const small = SMALL_UNITS[character];
  if (small !== undefined) {
    const section = (sum.section ?? 0n) + (sum.coefficient ?? 1n) * BigInt(small);
    return { ...sum, section, coefficient: null };
  }
  const large = LARGE_UNITS[character];
  if (large !== undefined) {
    const omitted = sum.coefficient === null && sum.section === null;
    const counted = omitted ? 1n : (sum.section ?? 0n) + (sum.coefficient ?? 0n);
    return { total: sum.total + counted * BigInt(large), section: null, coefficient: null };
  }
  const digit = BigInt(digitOf(character) ?? 0);
  return { ...sum, coefficient: (sum.coefficient ?? 0n) * TEN + digit };
};

const isNumeral = (character: string): boolean =>
  digitOf(character) !== undefined ||
  SMALL_UNITS[character] !== undefined ||
  LARGE_UNITS[character] !== undefined;

// 二十三, 三百五, 一万二千: digits counted by the units after them.
const byUnits = (characters: string[]): string => {
  const read = characters.reduce(readUnit, START);
  return String(read.total + (read.section ?? 0n) + (read.coefficient ?? 0n));
};

const circledValue = (text: string): string | null => {
  const code = text.length === 1 ? text.charCodeAt(0) : NaN;
  return code >= CIRCLED_ONE && code <= CIRCLED_TWENTY ? String(code - CIRCLED_ONE + 1) : null;
};

// A number written in digits, in kanji or circled (①), as a string so 「03」 and 「3」 agree;
// anything else is returned as written.
export const numberValue = (text: string): string => {
  const characters = [...text.replace(SPACES, "")];
  if (characters.length === 0) return text;
  const circled = circledValue(characters.join(""));
  if (circled !== null) return circled;
  const plain = digitByDigit(characters);
  if (plain !== null) return plain;
  return characters.every(isNumeral) ? byUnits(characters) : text;
};
