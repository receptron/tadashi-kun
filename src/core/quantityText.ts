// A unit that begins with a digit would run into the number (3 and "100円" read as 3100円).
const STARTS_WITH_DIGIT = /^\s*\p{Nd}/u;

export const valueWithUnit = (value: number, unit: string): string =>
  STARTS_WITH_DIGIT.test(unit) ? `${value}（単位「${unit}」）` : `${value}${unit}`;
