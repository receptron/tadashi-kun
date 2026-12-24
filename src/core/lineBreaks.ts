import type { Article } from "./articles.js";

const DIGITS = "0123456789０１２３４５６７８９〇一二三四五六七八九十百千";
const CONNECTORS = ["から", "乃至", "ないし", "～", "〜", "―", "-", "、", "，", ",", "・"].concat([
  "及び",
  "又は",
  "若しくは",
  "並びに",
]);
const PINPOINTS = ["本文", "ただし書", "但書", "前段", "後段", "柱書", "括弧書", "の規定"].concat([
  "各号",
  "各項",
  "（",
  "(",
  "【",
]);
// Every word the reading looks for, with N for any digit. Two characters can sit side by side in
// one of these words only if they sit side by side here.
const WORDS = [
  ...["第N条", "第N項", "第N号", "第N条のN", "第N条のN項", "第N条第N項第N号", "第N条N項"],
  ...["前項", "前号", "前条", "前各項", "前各号", "前各条", "前N項", "前N号", "前N条"],
  ...["同条", "同項", "同号", "次項", "次号", "次条", "本条", "本項", "本号"],
  ...["当該各項", "当該各号", "当該項", "当該号", "各条", "各項", "各号", "N条", "N項", "N号"],
  ...["次の各号", "次に掲げる", "次のいずれか", "次のとおり", "以下の各号"],
  ...["ただし", "但し", "なお", "この場合", "Nただし", "N但し", "Nなお", "Nこの場合"],
  ...["条", "項", "号", "N"].flatMap((end) =>
    [...CONNECTORS, ...PINPOINTS].map((c) => `${end}${c}`),
  ),
  ...PINPOINTS.flatMap((pinpoint) => CONNECTORS.map((c) => `${pinpoint}${c}`)),
  ...["）", ")", "】"].flatMap((close) => [...CONNECTORS, ...PINPOINTS].map((c) => `${close}${c}`)),
];

const unitsOf = (word: string): string[] =>
  Array.from(word).map((character) => (character === "N" ? DIGITS : character));

const pairsOf = (word: string): string[] => {
  const units = unitsOf(word);
  return units
    .slice(1)
    .flatMap((right, index) =>
      Array.from(units[index] ?? "").flatMap((left) =>
        Array.from(right, (each) => `${left}${each}`),
      ),
    );
};

const NEIGHBOURS = new Set([
  ...WORDS.flatMap(pairsOf),
  ...Array.from(DIGITS).flatMap((left) => Array.from(DIGITS, (right) => `${left}${right}`)),
]);

const SPACES = /[\s\u3000]+/gu;
// A title opened right after a reference word and not closed (第1条（守秘\n義務）から) may hold
// anything, so the words around it may run on past the line.
const OPEN_TITLE = /[条項号文書段定0-9０-９〇一二三四五六七八九十百千][（(【][^（）()【】]*$/u;
// A line that looks like an article's head but that the reader did not label as one (第一〇条).
const UNLABELLED_HEAD = /^第[0-9０-９〇一二三四五六七八九十百千]+条/u;
// A branch in kanji that the reader cut short (第1条の一 | 〇 乙。).
const KANJI_BRANCH = /の[〇一二三四五六七八九十百千]+$/u;
const KANJI_DIGIT = /^[〇一二三四五六七八九十百千]/u;

// The text a line break may fall inside, without spaces: an article's number belongs to its line.
const writtenLine = (article: Article): string =>
  (/^第/u.test(article.label) ? `${article.label}${article.text}` : article.text).replace(
    SPACES,
    "",
  );

const lastOf = (text: string): string => Array.from(text).pop() ?? "";
const firstOf = (text: string): string => Array.from(text)[0] ?? "";

// A break may fall inside a word when the characters on each side of it can sit side by side in one.
const mayCut = (before: string, after: string): boolean =>
  before !== "" &&
  after !== "" &&
  (OPEN_TITLE.test(before) || NEIGHBOURS.has(`${lastOf(before)}${firstOf(after)}`));

// Lines a word may be cut across, as the set of their indexes.
export const cutLines = (articles: readonly Article[]): Set<number> => {
  const texts = articles.map(writtenLine);
  return new Set(
    texts.flatMap((text, line) => {
      const next = texts[line + 1];
      return next !== undefined && mayCut(text, next) ? [line, line + 1] : [];
    }),
  );
};

const isMissedHead = (article: Article): boolean =>
  /^第/u.test(article.label)
    ? KANJI_BRANCH.test(article.label) && KANJI_DIGIT.test(article.text.trim())
    : article.line === undefined && UNLABELLED_HEAD.test(article.text.replace(SPACES, ""));

// Lines that look like an article's head the reader did not read whole, so the articles are not known.
// An item (① 第1条。) cites an article and is no head.
export const missedHeads = (articles: readonly Article[]): number[] =>
  articles.flatMap((article, line) => (isMissedHead(article) ? [line] : []));
