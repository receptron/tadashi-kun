import { articleNumber } from "./lineDependencies.js";

// Numbers written in a person's words, read the way labels are: 「第２条」「第 二 条」 are 第2条,
// 「２ 行目」 is line 2.
const DIGIT = "[0-9０-９〇一二三四五六七八九十百千]";
const NUMERAL = `${DIGIT}+(?!${DIGIT})`;
const SPACE = "[\\s\\u3000]*";
const ARTICLE_MENTION = new RegExp(
  `第${SPACE}(${NUMERAL})${SPACE}条(?:${SPACE}の${SPACE}(${NUMERAL})(?!${SPACE}[条項号]))?`,
  "g",
);
const LINE_MENTION = new RegExp(`(${NUMERAL})${SPACE}行目`, "g");
const ARTICLE_LABEL = new RegExp(`^第(${NUMERAL})条(?:の(${NUMERAL}))?$`);
const LINE_IN_LABEL = /([0-9]+)行目）?$/;

const canonicalArticle = (number: string, branch: string | undefined): string =>
  branch === undefined
    ? `第${articleNumber(number)}条`
    : `第${articleNumber(number)}条の${articleNumber(branch)}`;

// Each mention as the labels it may name: 「第2条の3」 is article 2-3, or article 2 and then words
// (「第2条の3日以内」), so both are given.
export const articleMentions = (text: string): string[][] =>
  [...text.matchAll(ARTICLE_MENTION)].map((found) => {
    const base = canonicalArticle(found[1] ?? "", undefined);
    return found[2] === undefined ? [base] : [canonicalArticle(found[1] ?? "", found[2]), base];
  });

export const lineMentions = (text: string): number[] =>
  [...text.matchAll(LINE_MENTION)].map((found) => articleNumber(found[1] ?? ""));

// A label in the same form as a mention, or null when the label is not a 第N条.
export const articleOfLabel = (label: string): string | null => {
  const found = ARTICLE_LABEL.exec(label);
  return found === null ? null : canonicalArticle(found[1] ?? "", found[2]);
};

// The line number a label carries (「5行目」「①（5行目）」), or null for a 第N条.
export const lineOfLabel = (label: string): number | null => {
  const found = LINE_IN_LABEL.exec(label);
  return found?.[1] === undefined ? null : Number(found[1]);
};
