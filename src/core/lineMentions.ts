import { articleNumber } from "./articleNumber.js";

// Numbers written in a person's words, read the way labels are: 「第２条」「第 二 条」 are 第2条,
// 「２ 行目」 is line 2.
const DIGIT = "[0-9０-９〇一二三四五六七八九十百千]";
const NUMERAL = `${DIGIT}+(?!${DIGIT})`;
const SPACE = "[\\s\\u3000]*";
// A paragraph or item after the article (「第16条2項」「第8条第2項第1号」) is part of the mention: the
// mention names the whole article, so its paragraphs are covered.
// Each run of spaces has one place to go, so a long run cannot be split many ways.
const PART = `(?:${SPACE}(?:の${SPACE})?(?:第${SPACE})?${NUMERAL}${SPACE}[項号])*`;
const ARTICLE_MENTION = new RegExp(
  `第${SPACE}(${NUMERAL})${SPACE}条(?:${SPACE}の${SPACE}(${NUMERAL})(?!${SPACE}[条項号]))?${PART}`,
  "g",
);
const LINE_MENTION = new RegExp(`(?<!${DIGIT})(${NUMERAL})${SPACE}行目`, "g");
const ARTICLE_LABEL = new RegExp(`^第(${NUMERAL})条(?:の(${NUMERAL}))?$`);
const LINE_IN_LABEL = /([0-9]+)行目）?$/;

const canonicalArticle = (number: string, branch: string | undefined): string =>
  branch === undefined
    ? `第${articleNumber(number)}条`
    : `第${articleNumber(number)}条の${articleNumber(branch)}`;

// Digits run together before a paragraph (「第1条の２二項」「第1条の22項」) may be the branch and then
// the paragraph (第1条の2 第2項), which the reading above takes as article 1's paragraph, so every
// shorter branch of up to three digits is read too.
const RUN_TOGETHER_BRANCH = new RegExp(
  `第${SPACE}(${NUMERAL})${SPACE}条${SPACE}の${SPACE}(${DIGIT}{2,})${SPACE}[項号]`,
  "g",
);

// A branch number has a few digits at most, so only that many are tried, however long the run.
const LONGEST_BRANCH_DIGITS = 3;

const shorterBranches = (found: RegExpMatchArray): string[][] => {
  const digits = Array.from(found[2] ?? "").slice(0, LONGEST_BRANCH_DIGITS + 1);
  const article = canonicalArticle(found[1] ?? "", undefined);
  return digits
    .slice(1)
    .map((_, end) => [
      canonicalArticle(found[1] ?? "", digits.slice(0, end + 1).join("")),
      article,
    ]);
};

// Each mention as the labels it may name: 「第2条の3」 is article 2-3, or article 2 and then words
// (「第2条の3日以内」), so both are given.
// A run longer than the shortest branches tried (「第1条の百二十三２項」) may hold a branch never tried.
export const hasUntriedBranch = (text: string): boolean =>
  [...text.matchAll(RUN_TOGETHER_BRANCH)].some(
    (found) => Array.from(found[2] ?? "").length > LONGEST_BRANCH_DIGITS + 1,
  );

export const articleMentions = (text: string): string[][] => [
  ...[...text.matchAll(ARTICLE_MENTION)].map((found) => {
    const base = canonicalArticle(found[1] ?? "", undefined);
    return found[2] === undefined ? [base] : [canonicalArticle(found[1] ?? "", found[2]), base];
  }),
  ...[...text.matchAll(RUN_TOGETHER_BRANCH)].flatMap(shorterBranches),
];

// What is left once readable mentions are taken out and still names a line: 前条・本項・同号, a number
// without 第 (「5条」), a 第N not closed by 条 (「第2項」「第2、3条」), or a range whose inside is unnamed.
// 「同条件」「全3項目」「本条例」 are words of their own, not references.
const NOT_A_UNIT = "(?![件例約目令])";
// 前・次 always name a place (前条例外規定, 前二条例); only 本・同 and the like start words of their own.
export const RELATIVE = new RegExp(
  `[前次]${SPACE}(?:(?:各|${NUMERAL})${SPACE})?[条項号]|[同本当該各]${SPACE}[条項号]${NOT_A_UNIT}`,
);
// A dangling 第N names a line only with a unit or in a list (「第2項」「第2、3条」), not 「第1営業日」.
const BARE_NUMBER = new RegExp(
  `(?<!${DIGIT})${NUMERAL}${SPACE}[条項号]${NOT_A_UNIT}|第${SPACE}${NUMERAL}${SPACE}(?:[条項号]${NOT_A_UNIT}|[、，,・]|及び|又は|若しくは)`,
);
const RANGE_AFTER_MENTION = new RegExp(`\u0000${SPACE}(?:から|乃至|ないし|[～〜―-])`);
// 「第1号」 alone in a sentence that names an article is read as that article's, covered whole.
const PART_ALONE = new RegExp(`第${SPACE}${NUMERAL}${SPACE}[項号]`, "g");
const SENTENCES = /(?<=。)/;

const unreadableSentence = (sentence: string): boolean => {
  if (hasUntriedBranch(sentence)) return true;
  const marked = sentence.replace(ARTICLE_MENTION, "\u0000");
  if (RANGE_AFTER_MENTION.test(marked)) return true;
  const rest = marked.replace(LINE_MENTION, "");
  const unnamed = marked === sentence ? rest : rest.replace(PART_ALONE, "");
  return RELATIVE.test(unnamed) || BARE_NUMBER.test(unnamed);
};

export const unreadableReference = (text: string): boolean =>
  text.split(SENTENCES).some(unreadableSentence);

// Text quoted from the lines an answer is about is the document's own, whose references the redo
// spread already follows; any other quotation is the person's words and is read like the rest.
const QUOTED = /「([^「」]*)」|『([^『』]*)』/g;

export const withoutExcerpts = (text: string, isExcerpt: (quoted: string) => boolean): string =>
  text.replace(QUOTED, (quote, inBrackets?: string, inDouble?: string) => {
    const inner = inBrackets ?? inDouble ?? "";
    return inner !== "" && isExcerpt(inner) ? "" : quote;
  });

// The text with each readable 第N条 mention (and the 項・号 after it) taken out.
export const withoutArticleMentions = (text: string): string =>
  text.replace(ARTICLE_MENTION, "\u0000");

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
