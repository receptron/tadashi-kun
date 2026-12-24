import type { Article } from "./articles.js";
import { isSectionMark } from "./articleHeads.js";
import { PAIRED_CLOSERS, PAIRED_OPENERS } from "./brackets.js";

const DIGITS = "0123456789０１２３４５６７８９〇一二三四五六七八九十百千";
// The pieces references are built from (N for any digit). Any piece may follow any other
// (第1条の2第3項, 前条本文から第5条まで, 第1条（支給）第2項, 当該条), so two characters can sit side by
// side in a reference when they do inside one piece, or when one piece can end with the first and
// another start with the second.
const PIECES = [
  ...["第", "N", "の", "条", "項", "号", "前", "次", "同", "本", "当該", "当", "各", "以下"],
  ...["から", "乃至", "ないし", "～", "〜", "―", "‐", "-"],
  ...["本文", "ただし書", "但書", "前段", "後段", "柱書", "括弧書", "の規定", "規定"],
  ...["本規程", "規程", "規則", "規約", "法律", "法", "令", "条例", "要綱"],
  ...Array.from(PAIRED_OPENERS + PAIRED_CLOSERS),
];
// Words that join two references, each whole on its side (第1条又は第2条), so only their starts count.
const JOINS = ["及び", "又は", "若しくは", "並びに", "、", "，", ",", "・"];
// Whole phrases that nothing is joined to except at their ends, read as written.
const PHRASES = ["次の各号", "次に掲げる", "次のいずれか", "次のとおり", "以下の各号"].concat([
  "ただし",
  "但し",
  "なお",
  "この場合",
]);

const unitsOf = (piece: string): string[] =>
  Array.from(piece).map((character) => (character === "N" ? DIGITS : character));

const pairsWithin = (piece: string): string[] => {
  const units = unitsOf(piece);
  return units
    .slice(1)
    .flatMap((right, index) =>
      Array.from(units[index] ?? "").flatMap((left) =>
        Array.from(right, (each) => `${left}${each}`),
      ),
    );
};

const ENDS = PIECES.flatMap((piece) => Array.from(unitsOf(piece).at(-1) ?? ""));
const STARTS = PIECES.concat(PHRASES, JOINS).flatMap((piece) =>
  Array.from(unitsOf(piece)[0] ?? ""),
);
const NEIGHBOURS = new Set([
  ...PIECES.concat(PHRASES, JOINS).flatMap(pairsWithin),
  ...ENDS.flatMap((left) => STARTS.map((right) => `${left}${right}`)),
]);

const SPACES = /[\s\u3000]+/gu;
// A title opened right after a reference word (第1条（守秘\n義務）から) may hold anything, so a word
// around it may run on over every line until the title closes.
const REFERENCE_END = /[条項号文書段定0-9０-９〇一二三四五六七八九十百千]/u;
const OPENERS = PAIRED_OPENERS;
const CLOSERS = PAIRED_CLOSERS;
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

// No word the reading looks for runs on past these, so a line ending in one is not cut.
const ENDS_A_WORD = new Set(Array.from("、，,・"));

// A break may fall inside a reference when the characters on each side can sit side by side in one.
// 条・項・号 end a reference only after a number or a word that takes one (第1号, 前条, 当該項),
// not in an ordinary word (登録番号).
const UNIT = /[条項号]$/u;
const UNIT_AFTER = /(?:[0-9０-９〇一二三四五六七八九十百千前次同本各該]|当該)[条項号]$/u;

const mayCut = (before: string, after: string): boolean =>
  !ENDS_A_WORD.has(lastOf(before)) &&
  (!UNIT.test(before) || UNIT_AFTER.test(before)) &&
  NEIGHBOURS.has(`${lastOf(before)}${firstOf(after)}`);

// titleAt is the depth a title opened after a reference sits at; it stays open until that bracket
// closes, whatever brackets surround or nest inside it. A title right after a closed title is one
// too (第1条（支給）（特例）).
type TitleWalk = { depth: number; titleAt: number | null; previous: string; closedTitle: boolean };

const opensTitle = (walk: TitleWalk): boolean =>
  walk.titleAt === null && (walk.closedTitle || REFERENCE_END.test(walk.previous));

const stepTitle = (walk: TitleWalk, character: string): TitleWalk => {
  if (OPENERS.includes(character)) {
    const depth = walk.depth + 1;
    const titleAt = opensTitle(walk) ? depth : walk.titleAt;
    return { depth, titleAt, previous: character, closedTitle: false };
  }
  if (CLOSERS.includes(character) && walk.depth > 0) {
    const closing = walk.titleAt === walk.depth;
    return {
      depth: walk.depth - 1,
      titleAt: closing ? null : walk.titleAt,
      previous: character,
      closedTitle: closing,
    };
  }
  return { ...walk, previous: character, closedTitle: false };
};

// Whether a title opened after a reference is still open at the end of each line.
const openTitles = (texts: string[]): boolean[] =>
  texts.reduce(
    (state: { walk: TitleWalk; open: boolean[] }, text) => {
      const walk = Array.from(text).reduce(stepTitle, state.walk);
      state.open.push(walk.titleAt !== null);
      return { walk, open: state.open };
    },
    { walk: { depth: 0, titleAt: null, previous: "", closedTitle: false }, open: [] },
  ).open;

// A line that is only a title (（目的）) stands before its article's head and cuts nothing.
const isTitleLine = (text: string): boolean => /^[（(【][^（）()【】]*[）)】]$/u.test(text);

// Lines a word may be cut across, as the set of their indexes.
export const cutLines = (articles: readonly Article[]): Set<number> => {
  const texts = articles.map(writtenLine);
  const open = openTitles(texts);
  return new Set(
    articles.flatMap((article, line) => {
      const text = texts[line] ?? "";
      const next = texts[line + 1] ?? "";
      if (text === "" || next === "") return [];
      if (open[line] === true) return [line, line + 1];
      if (isTitleLine(text) || isSectionMark(article)) return [];
      return mayCut(text, next) ? [line, line + 1] : [];
    }),
  );
};

// A branch the reader may have cut short: 第1条の一 | 〇 乙。, or 第1条の2 | 0 乙。 (第1条の20).
const NUMERIC_BRANCH = /の[0-9０-９]+$/u;
const NUMERIC_DIGIT = /^[0-9０-９]/u;

const isMissedHead = (article: Article): boolean =>
  /^第/u.test(article.label)
    ? (KANJI_BRANCH.test(article.label) && KANJI_DIGIT.test(article.text.trim())) ||
      (NUMERIC_BRANCH.test(article.label) && NUMERIC_DIGIT.test(article.text.trim()))
    : article.line === undefined && UNLABELLED_HEAD.test(article.text.replace(SPACES, ""));

// Lines that look like an article's head the reader did not read whole, so the articles are not known.
// An item (① 第1条。) cites an article and is no head.
export const missedHeads = (articles: readonly Article[]): number[] =>
  articles.flatMap((article, line) => (isMissedHead(article) ? [line] : []));

// A line ends its sentence (。), is a title, an item or 附則, so the next line starts afresh.
const TERMINATED = /[。．]$/u;
const isItem = (article: Article): boolean => article.line !== undefined;

// An item may end in a noun (① 氏名) before the next item, a paragraph number or a head, but a plain
// line after it can only be the rest of the item (① 第1条\n［支給］から…).
const STARTS_ANEW = /^(?:[0-9０-９]+[\s\u3000]|第)/u;
const itemEndsCleanly = (next: Article | undefined): boolean =>
  next === undefined ||
  isItem(next) ||
  STARTS_ANEW.test(/^第/u.test(next.label) ? next.label : next.text.trim());

const endsCleanly = (article: Article, next: Article | undefined): boolean => {
  const text = article.text.trim();
  if (TERMINATED.test(text) || isTitleLine(text) || isSectionMark(article)) return true;
  return isItem(article) && itemEndsCleanly(next);
};

// A line break where a sentence may run on (本規程\n第二条の一\n部を…): a line that looks like a head
// may be a wrapped mention, so which article a line sits in is not proved.
export const hasLooseBreak = (articles: readonly Article[]): boolean =>
  articles.slice(0, -1).some((article, line) => !endsCleanly(article, articles[line + 1]));
