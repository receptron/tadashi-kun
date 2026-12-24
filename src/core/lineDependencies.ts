import type { Article } from "./articles.js";

// The lines another line leans on, as an inclusive span of line indexes.
export type Span = { from: number; to: number };

const NUMBER = "[0-9０-９〇一二三四五六七八九十百]+";
const ARTICLE_HEAD = new RegExp(`^第\\s*(${NUMBER})\\s*条`);
const ARTICLE_MENTION = new RegExp(`第\\s*(${NUMBER})\\s*条`, "g");
const KANJI_DIGITS = "〇一二三四五六七八九";
const FULL_WIDTH_ZERO = 0xff10;
const TEN = 10;
const HUNDRED = 100;
const THOUSAND = 1000;

const PREVIOUS_LINE = /^(?:ただし|但し|なお|この場合)|前項|前号|同項|同号|[☑☐☒■□✓✔]/;
const EARLIER_IN_ARTICLE = new RegExp(`前各項|前各号|同条|前${NUMBER}項`);
const PREVIOUS_ARTICLE = /前条/;
const NEXT_LINE = /次項|次号/;
const REST_OF_ARTICLE = /次の各号|次に掲げる|次のいずれか|次のとおり|以下の各号/;
const NEXT_ARTICLE = /次条/;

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
  const read = [...digits].reduce(addKanji, { total: 0, digit: 0 });
  return read.total + read.digit;
};

// A line starts an article when its label or its text begins with 第N条.
const headNumber = (article: Article): number | null => {
  const head = ARTICLE_HEAD.exec(article.label.trim()) ?? ARTICLE_HEAD.exec(article.text.trim());
  return head?.[1] === undefined ? null : articleNumber(head[1]);
};

type Articles = { numberOf: (number | null)[]; spans: Map<number, Span> };

const articleSpans = (articles: readonly Article[]): Articles => {
  const spans = new Map<number, Span>();
  const numberOf = articles.reduce((numbers: (number | null)[], article, index) => {
    const head = headNumber(article);
    const current = head ?? numbers[index - 1] ?? null;
    if (current !== null) {
      const span = head === null ? spans.get(current) : undefined;
      spans.set(current, { from: span?.from ?? index, to: index });
    }
    numbers.push(current);
    return numbers;
  }, []);
  return { numberOf, spans };
};

const lineSpan = (index: number, count: number): Span[] =>
  index >= 0 && index < count ? [{ from: index, to: index }] : [];

// One slot per kind of reference the words make, listing the place it points to (empty when none);
// the place is looked up only for words that are there.
const slot = (said: boolean, spans: () => Span[]): Span[][] => (said ? [spans()] : []);

const spanOf = (groups: Articles, number: number | null): Span[] => {
  const found = number === null ? undefined : groups.spans.get(number);
  return found === undefined ? [] : [found];
};

const relativeSpans = (index: number, text: string, groups: Articles, count: number): Span[][] => {
  const own = groups.numberOf[index] ?? null;
  const span = own === null ? undefined : groups.spans.get(own);
  return [
    ...slot(PREVIOUS_LINE.test(text), () => lineSpan(index - 1, count)),
    ...slot(EARLIER_IN_ARTICLE.test(text), () =>
      span !== undefined && span.from < index ? [{ from: span.from, to: index - 1 }] : [],
    ),
    ...slot(PREVIOUS_ARTICLE.test(text), () => spanOf(groups, own === null ? null : own - 1)),
    ...slot(NEXT_LINE.test(text), () => lineSpan(index + 1, count)),
    ...slot(REST_OF_ARTICLE.test(text), () =>
      span !== undefined && span.to > index ? [{ from: index + 1, to: span.to }] : [],
    ),
    ...slot(NEXT_ARTICLE.test(text), () => spanOf(groups, own === null ? null : own + 1)),
  ];
};

// A line opening an article with its own number does not mention it.
const mentionSlots = (index: number, text: string, groups: Articles): Span[][] =>
  [...text.matchAll(ARTICLE_MENTION)].flatMap((match) => {
    const number = articleNumber(match[1] ?? "");
    const isOwn = groups.numberOf[index] === number && match.index === 0;
    return isOwn ? [] : [spanOf(groups, number)];
  });

// Each line's references: one slot per kind the words use (直前の行, 前各項, 前条, 次項, 次の各号,
// 次条, in that order), then one per 第N条 mentioned, in order. A slot lists the lines it points to,
// empty when it names no line, so the same words always give the same slots.
export const lineReferences = (articles: readonly Article[]): Span[][][] => {
  const groups = articleSpans(articles);
  return articles.map((article, index) => [
    ...relativeSpans(index, article.text, groups, articles.length),
    ...mentionSlots(index, article.text, groups),
  ]);
};

// Which lines each line refers to (前項, 前条, 第N条, ただし…), so a change on one side reaches the other.
export const lineDependencies = (articles: readonly Article[]): Span[][] =>
  lineReferences(articles).map((slots) => slots.flat());
