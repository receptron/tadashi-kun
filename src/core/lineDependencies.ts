import type { Article } from "./articles.js";

// The lines another line leans on, as an inclusive span of line indexes.
export type Span = { from: number; to: number };

const DIGIT = "[0-9０-９〇一二三四五六七八九十百千]";
// A whole numeral: never a prefix of a longer one (「第1条の20項」 is not 第1条の2 and then 0項).
const NUMBER = `${DIGIT}+(?!${DIGIT})`;
const ARTICLE_LABEL = new RegExp(`^第(${NUMBER})条(?:の(${NUMBER}))?$`);
const TEXT_HEAD = new RegExp(`^第\\s*(${NUMBER})\\s*条`);
const LINE_LABEL = /^[0-9]+行目$/;
// 「第2条の3」 may be the branch article 第2条の3, or 第2条 and words after it (「第2条の3日以内」).
const ARTICLE_MENTION = new RegExp(
  `第\\s*(${NUMBER})\\s*条(?:\\s*の\\s*(${NUMBER})(?!\\s*[条項号]))?`,
  "g",
);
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

// 第2条 is { main: 2, branch: 0 }; 第2条の3 is { main: 2, branch: 3 }.
type ArticleKey = { main: number; branch: number };

const keyText = (key: ArticleKey): string =>
  key.branch === 0 ? `${key.main}` : `${key.main}の${key.branch}`;

const keyOf = (main: string, branch: string | undefined): ArticleKey => ({
  main: articleNumber(main),
  branch: branch === undefined ? 0 : articleNumber(branch),
});

// A plain line whose text begins with 第N条 in a form the splitter did not take as a heading (第〇条).
// An item's text may also begin with 第1条 (「① 第1条の規定にかかわらず…」): that names an article.
const textHeadKey = (article: Article): ArticleKey | null => {
  const head = LINE_LABEL.test(article.label.trim()) ? TEXT_HEAD.exec(article.text.trim()) : null;
  return head?.[1] === undefined ? null : keyOf(head[1], undefined);
};

const headKey = (article: Article): ArticleKey | null => {
  const head = ARTICLE_LABEL.exec(article.label.trim());
  return head?.[1] === undefined ? textHeadKey(article) : keyOf(head[1], head[2]);
};

type Articles = {
  keyOf: (string | null)[];
  spans: Map<string, Span>;
  branches: Map<number, number[]>;
};

const articleSpans = (articles: readonly Article[]): Articles => {
  const spans = new Map<string, Span>();
  const branches = new Map<number, number[]>();
  const keys = articles.reduce((found: (string | null)[], article, index) => {
    const head = headKey(article);
    if (head !== null && head.branch > 0)
      branches.set(head.main, [...(branches.get(head.main) ?? []), head.branch]);
    const current = head === null ? (found[index - 1] ?? null) : keyText(head);
    if (current !== null) {
      const span = head === null ? spans.get(current) : undefined;
      spans.set(current, { from: span?.from ?? index, to: index });
    }
    found.push(current);
    return found;
  }, []);
  return { keyOf: keys, spans, branches };
};

const parsedKey = (text: string): ArticleKey => {
  const [main, branch] = text.split("の");
  return keyOf(main ?? "", branch);
};

// 前条 and 次条 step through the branches that exist: 前条 of 第2条 is the last branch of 第1条 (or
// 第1条), 前条 of 第1条の3 is the branch before it (or 第1条), 次条 of 第1条 its first branch (or 第2条).
const previousKey = (own: string, groups: Articles): string => {
  const { main, branch } = parsedKey(own);
  if (branch === 0) {
    const last = Math.max(0, ...(groups.branches.get(main - 1) ?? []));
    return keyText({ main: main - 1, branch: last });
  }
  const before = (groups.branches.get(main) ?? []).filter((other) => other < branch);
  return keyText({ main, branch: Math.max(0, ...before) });
};

const nextKey = (own: string, groups: Articles): string => {
  const { main, branch } = parsedKey(own);
  const after = (groups.branches.get(main) ?? []).filter((other) => other > branch);
  return after.length === 0
    ? keyText({ main: main + 1, branch: 0 })
    : keyText({ main, branch: Math.min(...after) });
};

const lineSpan = (index: number, count: number): Span[] =>
  index >= 0 && index < count ? [{ from: index, to: index }] : [];

// One slot per kind of reference the words make, null when it names no line here.
const slot = (said: boolean, spans: Span[]): (Span | null)[] => (said ? [spans[0] ?? null] : []);

const relativeSpans = (
  index: number,
  text: string,
  groups: Articles,
  count: number,
): (Span | null)[] => {
  const own = groups.keyOf[index] ?? null;
  const span = own === null ? undefined : groups.spans.get(own);
  const spanOf = (key: string): Span[] => {
    const found = groups.spans.get(key);
    return found === undefined ? [] : [found];
  };
  return [
    ...slot(PREVIOUS_LINE.test(text), lineSpan(index - 1, count)),
    ...slot(
      EARLIER_IN_ARTICLE.test(text),
      span !== undefined && span.from < index ? [{ from: span.from, to: index - 1 }] : [],
    ),
    ...slot(PREVIOUS_ARTICLE.test(text), own !== null ? spanOf(previousKey(own, groups)) : []),
    ...slot(NEXT_LINE.test(text), lineSpan(index + 1, count)),
    ...slot(
      REST_OF_ARTICLE.test(text),
      span !== undefined && span.to > index ? [{ from: index + 1, to: span.to }] : [],
    ),
    ...slot(NEXT_ARTICLE.test(text), own !== null ? spanOf(nextKey(own, groups)) : []),
  ];
};

const joined = (first: Span | undefined, second: Span | undefined): Span | null => {
  if (first === undefined || second === undefined) return first ?? second ?? null;
  return { from: Math.min(first.from, second.from), to: Math.max(first.to, second.to) };
};

// 「第1条の3」 with a 第1条の3 in the text could still be 第1条 and 「3日以内」, so it covers both.
const mentionedSpan = (match: RegExpMatchArray, groups: Articles): Span | null => {
  const base = groups.spans.get(keyText(keyOf(match[1] ?? "", undefined)));
  if (match[2] === undefined) return base ?? null;
  return joined(base, groups.spans.get(keyText(keyOf(match[1] ?? "", match[2]))));
};

// A heading read from the text starts with its own number, which is not a mention of it.
const mentionedSpans = (article: Article, groups: Articles): (Span | null)[] => {
  const ownHead = textHeadKey(article) !== null;
  return [...article.text.matchAll(ARTICLE_MENTION)].flatMap((match) =>
    ownHead && match.index === 0 ? [] : [mentionedSpan(match, groups)],
  );
};

// Each line's references, null where one names no line: one slot per kind the words use (直前の行,
// 前各項, 前条, 次項, 次の各号, 次条, in that order), then one per 第N条 mentioned, in order. The
// same words always give the same slots, so two readings compare slot by slot.
export const lineReferences = (articles: readonly Article[]): (Span | null)[][] => {
  const groups = articleSpans(articles);
  return articles.map((article, index) => [
    ...relativeSpans(index, article.text, groups, articles.length),
    ...mentionedSpans(article, groups),
  ]);
};

export const isSpan = (reference: Span | null): reference is Span => reference !== null;

// Which lines each line refers to, so a change on one side reaches the other.
export const lineDependencies = (articles: readonly Article[]): Span[][] =>
  lineReferences(articles).map((references) => references.filter(isSpan));
