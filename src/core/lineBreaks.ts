import type { Article } from "./articles.js";
import { isSectionMark } from "./articleHeads.js";
import { articleNumber } from "./articleNumber.js";
import { mayBeOpenBrackets } from "./lineScan.js";
import { hasReferenceShape } from "./referenceShape.js";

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
//   - the line ends in 。 or ． with every bracket opened so far closed (。） may close a bracket opened
//     inside the sentence, as in 第1条（甲を除く。）\nから…, so the 。 has to be last)
//   - the line is only a title (（目的）) or 附則, not numbered, with every bracket closed
//   - the line is an item, every bracket closed, that ends in a noun but not in a piece of a
//     reference, and the next line is another item, a paragraph or an article; before a numbered
//     line, the item holds no reference that the number could carry on (① 第1条から本内規\n第3条)
// and in every case the next line starts cleanly: an article or paragraph whose number carries on the
// numbering before it, followed by a space and then words that start a sentence, or anything else
// that is not numbered. A number that does not carry on (第1条 after 第4条, １ after the first
// paragraph) is a mention or a cut word as often as a head.
const CLOSES_SENTENCE = /[。．]$/u;
const TITLE_LINE = /^[（(【][^（）()【】]*[）)】]$/u;
// A noun ends an item (① 氏名); a particle or an inflection (① 社員で) leaves its sentence open.
const ENDS_IN_NOUN = /[\p{Script=Han}\p{Script=Katakana}ー0-9０-９）)」』】］]$/u;
// Characters a reference can end in or run on from (前, 本規程, 第2, 別表), so an item ending in one
// may continue on the next line (別表\n１ に掲げる者). 条・項・号 end a reference only after a number
// or a word that takes one (第1号, 前条, 当該項), not in an ordinary word (登録番号).
const REFERENCE_PIECE_END =
  /[第前次同本該各及又若並0-9０-９〇一二三四五六七八九十百千程則約律法令例綱表図式欄紙記添章節編款]$/u;
const REFERENCE_UNIT_END = /(?:[0-9０-９〇一二三四五六七八九十百千前次同本各該]|当該)[条項号]$/u;
const NUMBER = "[0-9０-９〇一二三四五六七八九十百千]+";
// Words that carry on from a number rather than start a sentence (第1条 違反の場合, 第1条 本文から,
// 第3条 第2項まで).
const RUNS_ON = [
  "[をにのはがとでへもや、。，,]",
  `第?${NUMBER}[項号]`,
  ...["違反", "以", "まで", "から", "及び", "又は", "若しくは", "並びに", "中「"],
  ...["本文", "ただし書", "但書", "前段", "後段", "柱書", "括弧書", "各号"],
].join("|");
const STARTS_RUNNING_ON = new RegExp(`^(?:${RUNS_ON})`, "u");
const NUMBERED_LINE = /^[0-9０-９]/u;
const PARAGRAPH_START = /^([0-9０-９]+)[\s\u3000]+/u;
const LEADING_TITLES = /^(?:（[^（）]*）|\([^()]*\)|【[^【】]*】)+/u;
const HEAD_NUMBER = new RegExp(`^第(${NUMBER})条(?:の(${NUMBER}))?$`, "u");

const isItem = (article: Article): boolean => article.line !== undefined;
const isArticle = (article: Article): boolean => /^第/u.test(article.label);

// The words after a number start a sentence: some are left once titles are taken out, and they do not
// carry on from the number.
const startsSentence = (words: string): boolean => {
  const rest = words.replace(SPACES, "").replace(LEADING_TITLES, "");
  return rest !== "" && !STARTS_RUNNING_ON.test(rest);
};

type Place = { article: readonly number[] | null; paragraph: number };

const after = (place: Place, key: readonly number[]): boolean => {
  const last = place.article;
  if (last === null) return true;
  const [number = 0, branch = 0] = key;
  const [lastNumber = 0, lastBranch = 0] = last;
  return number > lastNumber || (number === lastNumber && branch > lastBranch);
};

export const headKey = (label: string): number[] | null => {
  const match = HEAD_NUMBER.exec(label);
  if (match === null) return null;
  return [articleNumber(match[1] ?? ""), match[2] === undefined ? 0 : articleNumber(match[2])];
};

type Step = { place: Place; carriesOn: boolean };

// Articles go up within the text, starting again after 附則; paragraphs go up by one within an
// article, the first paragraph being the article's own line.
const stepNumbering = (place: Place, article: Article): Step => {
  if (isSectionMark(article)) return { place: { article: null, paragraph: 0 }, carriesOn: true };
  if (isArticle(article)) {
    const key = headKey(article.label);
    if (key === null) return { place, carriesOn: false };
    const carriesOn = after(place, key);
    return { place: { article: carriesOn ? key : place.article, paragraph: 1 }, carriesOn };
  }
  const paragraph = isItem(article) ? null : PARAGRAPH_START.exec(article.text.trim());
  if (paragraph === null) return { place, carriesOn: true };
  const number = articleNumber(paragraph[1] ?? "");
  const carriesOn = number === place.paragraph + 1;
  return { place: { ...place, paragraph: Math.max(place.paragraph, number) }, carriesOn };
};

const carriesOnNumbering = (articles: readonly Article[]): boolean[] =>
  articles.reduce(
    (walk: { place: Place; flags: boolean[] }, article) => {
      const { place, carriesOn } = stepNumbering(walk.place, article);
      walk.flags.push(carriesOn);
      return { place, flags: walk.flags };
    },
    { place: { article: null, paragraph: 0 }, flags: [] },
  ).flags;

// A count after a branch number (第3条の2 つの要件, 第3条の2 日以内) reads as 第3条 followed by a
// quantity as well as a branch, so it does not start the branch's sentence.
const COUNT_AFTER_BRANCH = /^[つ個日月年時分週人件回円箇ヶケかカ倍割名号項条]/u;

const startsCleanly = (next: Article, carriesOn: boolean): boolean => {
  const text = next.text.trim();
  if (isArticle(next)) {
    const branch = /の/u.test(next.label) && COUNT_AFTER_BRANCH.test(text.replace(SPACES, ""));
    return carriesOn && !branch && next.unspaced !== true && startsSentence(text);
  }
  if (isItem(next) || !NUMBERED_LINE.test(text)) return true;
  const paragraph = PARAGRAPH_START.exec(text);
  return paragraph !== null && carriesOn && startsSentence(text.slice(paragraph[0].length));
};

const endsItemPlainly = (text: string): boolean =>
  ENDS_IN_NOUN.test(text) && !REFERENCE_PIECE_END.test(text) && !REFERENCE_UNIT_END.test(text);

const isNumbered = (next: Article): boolean =>
  isArticle(next) || PARAGRAPH_START.test(next.text.trim());

const itemEndsBefore = (item: Article, next: Article): boolean => {
  const text = item.text.trim();
  if (!endsItemPlainly(text)) return false;
  if (isItem(next)) return true;
  return isNumbered(next) && !hasReferenceShape(text);
};

const isTitleLine = (article: Article): boolean =>
  !isArticle(article) && !isItem(article) && TITLE_LINE.test(article.text.trim());

const provenAfter = (article: Article, next: Article, nextStartsCleanly: boolean): boolean => {
  if (!nextStartsCleanly) return false;
  if (CLOSES_SENTENCE.test(article.text.trim()) || isTitleLine(article)) return true;
  if (isSectionMark(article)) return true;
  return isItem(article) && itemEndsBefore(article, next);
};

// The breaks not proved to fall between sentences, each as the index of the line before it.
export const unprovenBreaks = (articles: readonly Article[]): number[] => {
  const open = mayBeOpenBrackets(articles);
  const carriesOn = carriesOnNumbering(articles);
  return articles.slice(0, -1).flatMap((article, line) => {
    const next = articles[line + 1];
    if (next === undefined) return [];
    const closed = (open[line] ?? 0) === 0;
    const clean = closed && startsCleanly(next, carriesOn[line + 1] ?? false);
    return provenAfter(article, next, clean) ? [] : [line];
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
