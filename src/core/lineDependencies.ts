import type { Article } from "./articles.js";
import { articleNumber } from "./articleNumber.js";
import { articleStructure, type Structure } from "./articleHeads.js";
import {
  ARTICLE_MENTION_SOURCE,
  RANGE_AFTER_MENTION,
  articleMentions,
  withoutArticleMentions,
} from "./lineMentions.js";

// The lines another line leans on, as an inclusive span of line indexes.
export type Span = { from: number; to: number };

// Every reading here may name more lines than the words mean, never fewer: a line named too often
// is only read again, while a line missed keeps work made under the old wording.
const NUMBER = "[0-9０-９〇一二三四五六七八九十百千]+";
const SPACE = "[\\s\\u3000]*";
const NOT_A_UNIT = "(?![件例約目令])";

const PREVIOUS_LINE_WORDS = "ただし|但し|なお|この場合";
const PREVIOUS_LINE = new RegExp(`^(?:${PREVIOUS_LINE_WORDS})|[☑☐☒■□✓✔]`);
const PREVIOUS_PART = new RegExp(`前${SPACE}[項号]${NOT_A_UNIT}`);
const SAME_PART = new RegExp(`同${SPACE}[条項号]${NOT_A_UNIT}`);
const EARLIER_IN_ARTICLE = new RegExp(
  `前${SPACE}各${SPACE}[項号]|前${SPACE}${NUMBER}${SPACE}[項号]`,
);
const PREVIOUS_ARTICLE = new RegExp(`前${SPACE}条${NOT_A_UNIT}`);
const PREVIOUS_ARTICLES = new RegExp(`前${SPACE}(各|${NUMBER})${SPACE}条${NOT_A_UNIT}`, "g");
const NEXT_PART = new RegExp(`次${SPACE}[項号]${NOT_A_UNIT}`);
const REST_OF_ARTICLE = /次の各号|次に掲げる|次のいずれか|次のとおり|以下の各号/;
const NEXT_ARTICLE = new RegExp(`次${SPACE}条${NOT_A_UNIT}`);
const OWN_ARTICLE = new RegExp(
  `本${SPACE}[条項号]${NOT_A_UNIT}|当該${SPACE}各?${SPACE}[項号]|第${SPACE}${NUMBER}${SPACE}[項号]`,
);
// 各号 right after a mention (第16条各号) is that article's, which the mention already names.
const AFTER_MENTION = new RegExp(`\u0000${SPACE}各${SPACE}[項号]`, "g");
const RECOGNIZED = new RegExp(
  [PREVIOUS_PART, SAME_PART, EARLIER_IN_ARTICLE, PREVIOUS_ARTICLES, PREVIOUS_ARTICLE]
    .concat([NEXT_PART, REST_OF_ARTICLE, NEXT_ARTICLE, OWN_ARTICLE])
    .map((pattern) => pattern.source)
    .join("|"),
  "g",
);
// What still names a place once the readable words are taken out (各号, 当該条, 5条, 第2、3条).
const LEFTOVER = new RegExp(
  [
    `[前次同本当該各]${SPACE}[条項号]${NOT_A_UNIT}`,
    `${NUMBER}${SPACE}[条項号]${NOT_A_UNIT}`,
    `第${SPACE}${NUMBER}${SPACE}(?:[、，,・～〜]|及び|又は|若しくは|から|乃至|ないし)`,
  ].join("|"),
);
// A range (第1条から第3条まで, 前条から第5条まで) names lines between its ends that no word names.
const RANGE = new RegExp(RANGE_AFTER_MENTION.source.replace("\u0000", "[\u0000\u0001]"));
// Every word the reading looks for, so a line break inside any of them is seen (前\n条, 第1条\nの2).
const CUT_WORDS = [
  ...[PREVIOUS_PART, SAME_PART, EARLIER_IN_ARTICLE, PREVIOUS_ARTICLES, PREVIOUS_ARTICLE, NEXT_PART]
    .concat([REST_OF_ARTICLE, NEXT_ARTICLE, OWN_ARTICLE, LEFTOVER])
    .map((pattern) => pattern.source),
  PREVIOUS_LINE_WORDS,
  ARTICLE_MENTION_SOURCE,
  `${ARTICLE_MENTION_SOURCE}${SPACE}(?:から|乃至|ないし|[～〜―-])`,
].map((source) => new RegExp(source, "uy"));
// Longer than any word the reading looks for.
const CUT_WINDOW = 24;

type Reading = Structure & {
  count: number;
  doubtfulSections: Set<number>;
  // A sentence starts on the line (after a 。, or with an article or paragraph number), so 同条 on it
  // looks back within the line only.
  startsSentence: boolean[];
};

const sectionEnd = (reading: Reading, line: number): number => {
  const section = reading.sectionOf[line];
  const next = reading.sectionOf.findIndex((each, index) => index > line && each !== section);
  return next === -1 ? reading.count - 1 : next - 1;
};

// An article runs to the next head that is plainly one, so a doubtful head in between counts both as
// an article of its own and as part of the article before it.
const spanOfHead = (reading: Reading, index: number): Span => {
  const head = reading.heads[index];
  if (head === undefined) return { from: 0, to: 0 };
  const next = reading.heads.find(
    (other) => other.line > head.line && other.plain && other.section === head.section,
  );
  const end = sectionEnd(reading, head.line);
  return { from: head.line, to: next === undefined ? end : Math.min(next.line - 1, end) };
};

const sectionSpan = (reading: Reading, line: number): Span => {
  const section = reading.sectionOf[line];
  const lines = reading.sectionOf.flatMap((each, index) => (each === section ? [index] : []));
  return { from: lines[0] ?? line, to: lines[lines.length - 1] ?? line };
};

const whole = (reading: Reading): Span[] => [{ from: 0, to: reading.count - 1 }];

// The article a line sits in, or its section when no article has begun there yet.
const placeOf = (reading: Reading, line: number): Span => {
  const head = reading.headOf[line];
  return head === null || head === undefined
    ? sectionSpan(reading, line)
    : spanOfHead(reading, head);
};

// Whichever doubtful heads are real, a line's article starts no earlier than the plain head before
// it and ends before the plain head after it, so that span holds every article it may sit in.
const widestPlace = (reading: Reading, line: number): Span => {
  const section = sectionSpan(reading, line);
  const plain = reading.heads.filter(
    (head) => head.plain && head.section === reading.sectionOf[line],
  );
  const start = plain.filter((head) => head.line <= line).at(-1)?.line ?? section.from;
  const next = plain.find((head) => head.line > line)?.line;
  return { from: start, to: next === undefined ? section.to : next - 1 };
};

type PlaceOf = (reading: Reading, line: number) => Span;

const before = (reading: Reading, line: number, place: PlaceOf = placeOf): Span[] => {
  const { from } = place(reading, line);
  if (from < line) return [{ from, to: line - 1 }];
  return line > 0 ? [{ from: line - 1, to: line - 1 }] : [];
};

const after = (reading: Reading, line: number, place: PlaceOf = placeOf): Span[] => {
  const { to } = place(reading, line);
  return to > line ? [{ from: line + 1, to }] : [];
};

// Other heads of the line's own section, counted in the order they are written.
const neighbours = (reading: Reading, line: number, offsets: number[]): Span[] => {
  const head = reading.headOf[line];
  if (head === null || head === undefined) return [];
  const section = reading.heads[head]?.section;
  return offsets.flatMap((offset) => {
    const other = reading.heads[head + offset];
    return other === undefined || other.section !== section
      ? []
      : [spanOfHead(reading, head + offset)];
  });
};

// 前条・次条 are read both ways when the numbers are not in written order: the article written
// before (after) it, and any article whose number is one less (more).
const besideByNumber = (reading: Reading, line: number, offset: number): Span[] => {
  const own = reading.heads[reading.headOf[line] ?? -1];
  if (own === undefined) return [];
  return reading.heads.flatMap((head, index) =>
    head.section === own.section &&
    head.number === own.number + offset &&
    index !== reading.headOf[line]
      ? [spanOfHead(reading, index)]
      : [],
  );
};

const distinct = (spans: Span[]): Span[] =>
  spans.filter(
    (span, index) =>
      spans.findIndex((other) => other.from === span.from && other.to === span.to) === index,
  );

const beside = (reading: Reading, line: number, offset: number): Span[] =>
  distinct([...neighbours(reading, line, [offset]), ...besideByNumber(reading, line, offset)]);

// Every 前N条 and 前各条 of the line counts; the farthest one reaches all the nearer ones.
const previousHeads = (reading: Reading, line: number, written: string[]): Span[] => {
  const own = reading.headOf[line] ?? 0;
  const counts = written.map((each) => (each === "各" ? own : articleNumber(each)));
  const count = Math.max(0, ...counts);
  return neighbours(
    reading,
    line,
    Array.from({ length: count }, (_, offset) => -(offset + 1)),
  );
};

// 同条・同項 point at what the sentence named before them; with nothing named, at anything.
// 同条 names what the sentence named before it; when the sentence began on an earlier line, that
// may be anywhere.
const sameSpans = (reading: Reading, line: number, text: string, place: PlaceOf): Span[] => {
  const marked = withoutArticleMentions(text);
  const at = SAME_PART.exec(marked)?.index ?? 0;
  const startsHere = reading.startsSentence[line] === true;
  const named = marked.slice(0, at).includes("\u0000");
  return named && startsHere ? before(reading, line, place) : whole(reading);
};

const slot = (said: boolean, spans: () => Span[]): Span[][] => (said ? [spans()] : []);

// Where a section holds a doubtful head, which article a line sits in is not known: words inside
// the article read the widest article it may sit in, and words naming other articles any line.
const relativeSlots = (reading: Reading, line: number, text: string): Span[][] => {
  const articles = [...text.matchAll(PREVIOUS_ARTICLES)].map((found) => found[1] ?? "");
  const known = !reading.doubtfulSections.has(reading.sectionOf[line] ?? 0);
  const place = known ? placeOf : widestPlace;
  const other = (spans: () => Span[]) => (known ? spans : () => whole(reading));
  return [
    // ただし after a list may qualify the whole list, not only its last item.
    ...slot(PREVIOUS_LINE.test(text), () => before(reading, line, place)),
    ...slot(PREVIOUS_PART.test(text), () => before(reading, line, place)),
    ...slot(SAME_PART.test(text), () => sameSpans(reading, line, text, place)),
    ...slot(EARLIER_IN_ARTICLE.test(text), () => before(reading, line, place)),
    ...slot(
      PREVIOUS_ARTICLE.test(text),
      other(() => beside(reading, line, -1)),
    ),
    ...slot(
      articles.length > 0,
      other(() => previousHeads(reading, line, articles)),
    ),
    ...slot(NEXT_PART.test(text), () => after(reading, line, place)),
    ...slot(REST_OF_ARTICLE.test(text), () => after(reading, line, place)),
    ...slot(
      NEXT_ARTICLE.test(text),
      other(() => beside(reading, line, 1)),
    ),
    ...slot(OWN_ARTICLE.test(withoutArticleMentions(text)), () => [place(reading, line)]),
  ];
};

// A 第N条 names that article in every section (an 附則 may name the body's); 「第2条の3」 may be
// article 2-3 or article 2 followed by words, so it names both.
const mentionSlots = (reading: Reading, text: string): Span[][] =>
  articleMentions(text).map((labels) =>
    reading.heads.flatMap((head, index) =>
      labels.includes(head.label) ? [spanOfHead(reading, index)] : [],
    ),
  );

const isLeftover = (text: string): boolean => {
  const read = withoutArticleMentions(text)
    .replace(AFTER_MENTION, "")
    .replace(RECOGNIZED, "\u0001");
  return LEFTOVER.test(read) || RANGE.test(read);
};

// The text a line break may fall inside: an article's number belongs to its line, an item's does not.
const writtenLine = (article: Article): string =>
  /^第/u.test(article.label) ? `${article.label}${article.text}` : article.text;

// How far past the end of `first` the longest word starting in it runs (0 when none crosses).
const reachPast = (first: string, following: string): number => {
  const tail = first.slice(-CUT_WINDOW);
  const joined = `${tail}${following.slice(0, CUT_WINDOW)}`;
  const ends = Array.from(tail, (__, start) => start).flatMap((start) =>
    CUT_WORDS.map((word) => {
      word.lastIndex = start;
      const found = word.exec(joined);
      return found === null ? 0 : start + found[0].length - tail.length;
    }),
  );
  return Math.max(0, ...ends);
};

// The lines after `line` that the first `reach` characters past its end fall on.
const linesReached = (texts: string[], line: number, reach: number): number[] =>
  texts
    .slice(line + 1)
    .reduce(
      (walk: { left: number; lines: number[] }, text, offset) =>
        walk.left <= 0
          ? walk
          : { left: walk.left - text.length, lines: [...walk.lines, line + 1 + offset] },
      { left: reach, lines: [] },
    ).lines;

// Lines a reference word is cut across, as the set of their indexes.
export const cutLines = (articles: readonly Article[]): Set<number> => {
  const texts = articles.map(writtenLine);
  return new Set(
    texts.flatMap((text, line) => {
      const reach = reachPast(text, texts.slice(line + 1).join(""));
      return reach > 0 ? [line, ...linesReached(texts, line, reach)] : [];
    }),
  );
};

// A doubtful head's number may be a mention whose branch the reader split off (第1条の2 3日以内 →
// 第1条の23日), so it names every article with that number.
const asMention = (reading: Reading, line: number): Span[][] => {
  const head = reading.heads.find((each) => each.line === line);
  if (head === undefined || head.plain) return [];
  return [
    reading.heads.flatMap((each, index) =>
      each.number === head.number ? [spanOfHead(reading, index)] : [],
    ),
  ];
};

const readSlots = (reading: Reading, articles: readonly Article[], cut: Set<number>) =>
  articles.map((article, line) => {
    const { text } = article;
    return [
      ...relativeSlots(reading, line, text),
      ...mentionSlots(reading, text),
      ...asMention(reading, line),
      ...slot(isLeftover(text), () => whole(reading)),
      ...slot(cut.has(line), () => whole(reading)),
    ];
  });

// Each line's references: one slot per kind the words use (直前の行, 前項, 同条, 前各項, 前条, 前N条,
// 次項, 次の各号, 次条, 本条, in that order), then one per 第N条 mentioned, then one per 第N条 a
// doubtful head names when read as a mention, then one for words no rule reads, then one when a line
// break cuts a reference word. A slot lists the lines it points to, empty when it names none.
export const lineReferences = (articles: readonly Article[]): Span[][][] => {
  const structure = articleStructure(articles);
  const doubtfulSections = new Set(
    structure.heads.flatMap((head) => (head.plain ? [] : [head.section])),
  );
  const startsSentence = articles.map(
    (article, line) =>
      line === 0 ||
      /^第/u.test(article.label) ||
      /^[0-9０-９]+[\s\u3000]/u.test(article.text) ||
      /[。．.]$/u.test(articles[line - 1]?.text.trim() ?? ""),
  );
  const reading: Reading = {
    ...structure,
    count: articles.length,
    doubtfulSections,
    startsSentence,
  };
  return readSlots(reading, articles, cutLines(articles));
};

// Which lines each line refers to (前項, 前条, 第N条, ただし…), so a change on one side reaches the other.
export const lineDependencies = (articles: readonly Article[]): Span[][] =>
  lineReferences(articles).map((slots) => slots.flat());
