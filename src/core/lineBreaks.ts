import type { Article } from "./articles.js";
import { isSectionMark } from "./articleHeads.js";
import { openBrackets } from "./lineScan.js";

const SPACES = /[\s\u3000]+/gu;
// A line that looks like an article's head but that the reader did not label as one (第一〇条).
const UNLABELLED_HEAD = /^第[0-9０-９〇一二三四五六七八九十百千]+条/u;
// A branch in kanji that the reader cut short (第1条の一 | 〇 乙。).
const KANJI_BRANCH = /の[〇一二三四五六七八九十百千]+$/u;
const KANJI_DIGIT = /^[〇一二三四五六七八九十百千]/u;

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

// Which line breaks are proved to fall between sentences. Only the shapes below prove one; any other
// break may fall inside a sentence or a word (前\n条, 本規程\n第二条の一部, ① 第1条\n［支給］から), so
// a line that looks like a head after it may be a wrapped mention.
//   - the line ends in 。 (a closing quote may follow) with every bracket opened so far closed
//   - the line is only a title (（目的）) or 附則, with every bracket closed
//   - the line is an item, every bracket closed, that ends in a noun but not in a piece of a
//     reference, and the next line is another item, a paragraph number followed by its sentence
//     (２ 前項の…) or an article whose words do not run on from its number (第2条 届け出る。)
const CLOSES_SENTENCE = /[。．][」』）)]*$/u;
const TITLE_LINE = /^[（(【][^（）()【】]*[）)】]$/u;
// A noun ends an item (① 氏名); a particle or an inflection (① 社員で) leaves its sentence open.
const ENDS_IN_NOUN = /[\p{Script=Han}\p{Script=Katakana}ー0-9０-９）)」』】］]$/u;
// Characters a reference can end in or run on from (前, 本規程, 第2), so an item ending in one may
// continue on the next line. 条・項・号 end a reference only after a number or a word that takes
// one (第1号, 前条, 当該項), not in an ordinary word (登録番号).
const REFERENCE_PIECE_END =
  /[第前次同本該各及又若並0-9０-９〇一二三四五六七八九十百千程則約律法令例綱]$/u;
const REFERENCE_UNIT_END = /(?:[0-9０-９〇一二三四五六七八九十百千前次同本各該]|当該)[条項号]$/u;
const RUNS_ON = "(?:[をにのはがとでへもや、。，,]|違反|以|まで|から|及び|又は|若しくは|並びに)";
const PARAGRAPH_START = new RegExp(`^[0-9０-９]+[\\s\\u3000]+(?!${RUNS_ON})`, "u");
const ARTICLE_WORDS_RUN_ON = new RegExp(`^${RUNS_ON}`, "u");

const endsItemPlainly = (text: string): boolean =>
  ENDS_IN_NOUN.test(text) && !REFERENCE_PIECE_END.test(text) && !REFERENCE_UNIT_END.test(text);

const isItem = (article: Article): boolean => article.line !== undefined;

const startsAnew = (next: Article): boolean => {
  if (isItem(next)) return true;
  if (/^第/u.test(next.label)) return !ARTICLE_WORDS_RUN_ON.test(next.text.trim());
  return PARAGRAPH_START.test(next.text.trim());
};

const provenAfter = (article: Article, next: Article, closed: boolean): boolean => {
  const text = article.text.trim();
  // 第1条違反の場合は… starts a sentence with a mention, not an article.
  if (!closed || (/^第/u.test(next.label) && ARTICLE_WORDS_RUN_ON.test(next.text.trim()))) {
    return false;
  }
  if (CLOSES_SENTENCE.test(text) || TITLE_LINE.test(text) || isSectionMark(article)) return true;
  return isItem(article) && endsItemPlainly(text) && startsAnew(next);
};

// The breaks not proved to fall between sentences, each as the index of the line before it.
export const unprovenBreaks = (articles: readonly Article[]): number[] => {
  const open = openBrackets(articles);
  return articles.slice(0, -1).flatMap((article, line) => {
    const next = articles[line + 1];
    const closed = (open[line]?.length ?? 0) === 0;
    return next === undefined || provenAfter(article, next, closed) ? [] : [line];
  });
};

// Lines joined by such breaks, each run as its line indexes in order: a sentence, or a part of one,
// that may hold a reference cut across its lines (前\n条).
export const linesRunTogether = (count: number, breaks: readonly number[]): number[][] => {
  const joins = new Set(breaks);
  return Array.from({ length: count }, (_, line) => line).reduce<number[][]>((runs, line) => {
    const last = runs.at(-1);
    if (last !== undefined && joins.has(line - 1)) last.push(line);
    else runs.push([line]);
    return runs;
  }, []);
};
