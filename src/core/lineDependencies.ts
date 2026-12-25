import type { Article } from "./articles.js";
import { articleNumber } from "./articleNumber.js";
import { articleStructure, type Structure } from "./articleHeads.js";
import { headKey, linesRunTogether, missedHeads, unprovenBreaks } from "./lineBreaks.js";
import {
  RELATIVE,
  articleMentions,
  hasUntriedBranch,
  lineMentions,
  withoutArticleMentions,
} from "./lineMentions.js";
import { PAIRED_CLOSERS, PAIRED_OPENERS } from "./brackets.js";
import { cutLines } from "./cutPairs.js";
import { CHECK_MARKS, PREVIOUS_LINE_WORDS, hasReferenceShape } from "./referenceShape.js";

// The lines another line leans on, as an inclusive span of line indexes.
export type Span = { from: number; to: number };

// Every reading here may name more lines than the words mean, never fewer: a line named too often
// is only read again, while a line missed keeps work made under the old wording.
const NUMBER = "[0-9０-９〇一二三四五六七八九十百千]+";
const SPACE = "[\\s\\u3000]*";
// A number is read from its first digit, so a long run of digits is not read again from each one.
const NUMBER_START = "(?<![0-9０-９〇一二三四五六七八九十百千])";
// 本・同 or a bare number may start a word of its own (本条例, 同条件); 前・次 always name a place (前条例外規定).
const NOT_A_UNIT = "(?![件例約目令])";

const inClass = (characters: string): string => characters.replace(/[\]\\^-]/gu, "\\$&");
// Read with spaces taken out (ただ し), after any paragraph number (２ ただし、…).
// A ただし after a 。 on the line (② 役員。ただし、いずれも…) may qualify the whole list too.
const PREVIOUS_LINE = new RegExp(
  `(?:^[0-9０-９]*|[。．、，,]|[${inClass(PAIRED_OPENERS)}])(?:${PREVIOUS_LINE_WORDS})|[${CHECK_MARKS}]`,
);
const PREVIOUS_PART = new RegExp(`前${SPACE}[項号]`);
const SAME_PART = new RegExp(`同${SPACE}[条項号]${NOT_A_UNIT}`);
const EARLIER_IN_ARTICLE = new RegExp(
  `前${SPACE}各${SPACE}[項号]|前${SPACE}${NUMBER}${SPACE}[項号]`,
);
const PREVIOUS_ARTICLE = new RegExp(`前${SPACE}条`);
const PREVIOUS_ARTICLES = new RegExp(`前${SPACE}(各|${NUMBER})${SPACE}条`, "g");
const NEXT_PART = new RegExp(`次${SPACE}[項号]`);
const REST_OF_ARTICLE = /次の各号|次に掲げる|次のいずれか|次のとおり|以下の各号/;
const NEXT_ARTICLE = new RegExp(`次${SPACE}条`);
const OWN_ARTICLE = new RegExp(
  `本${SPACE}[条項号]${NOT_A_UNIT}|当該${SPACE}(?:各${SPACE})?[項号]|第${SPACE}${NUMBER}${SPACE}[項号]`,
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
// What still names a place once the readable words are taken out (各号, 当該条, 次二条, 5条, 第2、3条),
// read as an answer's words are.
const LEFTOVER = new RegExp(
  [
    RELATIVE.source,
    `${NUMBER_START}${NUMBER}${SPACE}[条項号]${NOT_A_UNIT}`,
    `第${SPACE}${NUMBER}${SPACE}(?:[、，,・～〜]|及び|又は|若しくは|から|乃至|ないし)`,
  ].join("|"),
);
// A range (第1条から第3条まで, 前条から第5条まで, 第1条（甲）から, 第1条各号から) names lines between
// its ends that no word names, so such a line names every line. Either end gives it away: a reference
// right before the connector, or one right after it (第1条後段（例外）から第3条, の規定から第3条).
const CONNECTOR = "(?:から|乃至|ないし|[～〜―‐-])";
const TITLE_SOURCE = "(?:（[^（）]*）|\\([^()]*\\)|【[^【】]*】)";
const REFERENCE = `(?:\u0000|前${SPACE}(?:(?:各|${NUMBER})${SPACE})?[条項号]|次${SPACE}[条項号]|[本同]${SPACE}[条項号]|第${SPACE}${NUMBER}${SPACE}[項号])`;
// A connector with a reference somewhere before it and one somewhere after it in the sentence
// (第1条（甲（例外））から本規程第3条, 第1条括弧書から本規程第3条): what lies between the reference and
// the connector is not read, so 前条の日から第5条 counts too.
const BETWEEN_REFERENCES = new RegExp(`${REFERENCE}[^。]*?${CONNECTOR}[^。]*?${REFERENCE}`, "u");
const BRACKETS = `${inClass(PAIRED_OPENERS)}${inClass(PAIRED_CLOSERS)}`;
const INNERMOST = new RegExp(
  `[${inClass(PAIRED_OPENERS)}][^${BRACKETS}]*[${inClass(PAIRED_CLOSERS)}]`,
  "gu",
);
// Brackets may hold a 。 of their own (第1条（甲を除く。）から第3条), so the line is also read with
// what they hold set aside.
const withoutBrackets = (text: string): string => {
  const peeled = text.replace(INNERMOST, "");
  return peeled === text ? text : withoutBrackets(peeled);
};
const RANGE_END = new RegExp(`${CONNECTOR}${SPACE}${REFERENCE}`, "u");
const RANGE = new RegExp(
  [
    `(?:\u0000|前${SPACE}(?:${NUMBER}${SPACE})?[条項号]|次${SPACE}[条項号]|[本同]${SPACE}[条項号])`,
    `(?:${SPACE}(?:${TITLE_SOURCE}|各${SPACE}[項号]|第${SPACE}${NUMBER}${SPACE}[項号]|本文|ただし書|但書|前段|後段|柱書|の規定))*`,
    `${SPACE}${CONNECTOR}`,
  ].join(""),
  "u",
);
type Reading = Structure & {
  count: number;
  doubtfulSections: Set<number>;
  plainHeads: Set<number>;
  // A sentence starts on the line (a plain head, or a paragraph number), so 同条 on it
  // looks back within the line only; a sentence may run on past a 。 inside brackets.
  startsSentence: boolean[];
};

// The last line of the run of lines each line's section covers.
const sectionEnds = (reading: Reading): number[] =>
  reading.sectionOf.reduceRight<number[]>(
    (ends, section, line) => {
      const next = ends[line + 1];
      ends[line] = next !== undefined && reading.sectionOf[line + 1] === section ? next : line;
      return ends;
    },
    Array.from({ length: reading.count }, () => reading.count - 1),
  );

// An article runs to the next head that is plainly one, so a doubtful head in between counts both as
// an article of its own and as part of the article before it. Worked out for every head at once, as
// many lines may name the same articles. Each caller gets its own copy, as the spans are handed out.
const headSpans = (reading: Reading): Span[] => {
  const ends = sectionEnds(reading);
  const nextPlain = new Map<number, number>();
  return reading.heads.reduceRight<Span[]>((spans, head, index) => {
    const next = nextPlain.get(head.section);
    const end = ends[head.line] ?? reading.count - 1;
    spans[index] = { from: head.line, to: next === undefined ? end : Math.min(next - 1, end) };
    if (head.plain) nextPlain.set(head.section, head.line);
    return spans;
  }, []);
};

const knownSpans = new WeakMap<Reading, Span[]>();
const spanOfHead = (reading: Reading, index: number): Span => {
  const spans = knownSpans.get(reading) ?? headSpans(reading);
  knownSpans.set(reading, spans);
  const span = spans[index];
  return span === undefined ? { from: 0, to: 0 } : { ...span };
};

// Sections and plain heads, for every line at once: many lines may ask for the same section.
type Places = { sections: Span[]; widest: Span[] };

const sectionStarts = (reading: Reading): number[] =>
  reading.sectionOf.reduce<number[]>((starts, section, line) => {
    const previous = starts[line - 1];
    starts.push(
      previous !== undefined && reading.sectionOf[line - 1] === section ? previous : line,
    );
    return starts;
  }, []);

// Whichever doubtful heads are real, a line's article starts no earlier than the plain head before
// it and ends before the plain head after it, so that span holds every article it may sit in.
const widestPlaces = (reading: Reading, sections: Span[]): Span[] => {
  const starts = sections.reduce<number[]>((found, section, line) => {
    const previous = found[line - 1];
    if (reading.plainHeads.has(line)) found.push(line);
    else found.push(previous !== undefined && section.from < line ? previous : section.from);
    return found;
  }, []);
  return sections.reduceRight<Span[]>((spans, section, line) => {
    const next = spans[line + 1];
    const to =
      line >= section.to
        ? section.to
        : reading.plainHeads.has(line + 1)
          ? line
          : (next?.to ?? line);
    spans[line] = { from: starts[line] ?? section.from, to };
    return spans;
  }, []);
};

const knownPlaces = new WeakMap<Reading, Places>();
const placesOf = (reading: Reading): Places => {
  const known = knownPlaces.get(reading);
  if (known !== undefined) return known;
  const ends = sectionEnds(reading);
  const sections = sectionStarts(reading).map((from, line) => ({ from, to: ends[line] ?? line }));
  const built = { sections, widest: widestPlaces(reading, sections) };
  knownPlaces.set(reading, built);
  return built;
};

const sectionSpan = (reading: Reading, line: number): Span => ({
  ...(placesOf(reading).sections[line] ?? { from: line, to: line }),
});

const whole = (reading: Reading): Span[] => [{ from: 0, to: reading.count - 1 }];

// The article a line sits in, or its section when no article has begun there yet.
const placeOf = (reading: Reading, line: number): Span => {
  const head = reading.headOf[line];
  return head === null || head === undefined
    ? sectionSpan(reading, line)
    : spanOfHead(reading, head);
};

const widestPlace = (reading: Reading, line: number): Span => ({
  ...(placesOf(reading).widest[line] ?? sectionSpan(reading, line)),
});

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
  const count = written.reduce(
    (farthest, each) =>
      Math.min(own, Math.max(farthest, each === "各" ? own : articleNumber(each))),
    0,
  );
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
  // A line before the first head belongs to no article, so its 次条 or 前項 may mean anything.
  const owned = reading.headOf[line] !== null && reading.headOf[line] !== undefined;
  const known = owned && !reading.doubtfulSections.has(reading.sectionOf[line] ?? 0);
  const place = known ? placeOf : widestPlace;
  const other = (spans: () => Span[]) => (known ? spans : () => whole(reading));
  return [
    // ただし after a list may qualify the whole list, not only its last item.
    ...slot(PREVIOUS_LINE.test(text.replace(/[\s\u3000]+/gu, "")), () =>
      before(reading, line, place),
    ),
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

const isRange = (marked: string): boolean =>
  RANGE.test(marked) ||
  RANGE_END.test(marked) ||
  [marked, withoutBrackets(marked)].some((each) => BETWEEN_REFERENCES.test(each));

const isLeftover = (text: string): boolean => {
  const read = withoutArticleMentions(text)
    .replace(AFTER_MENTION, "")
    .replace(RECOGNIZED, "\u0001");
  return LEFTOVER.test(read);
};

// A head's own number may hold the digits these read (第1条の２行目, 第1条の12342項), so the head is
// read with the words.
const namesUnreadPlace = (written: string): boolean =>
  hasUntriedBranch(written) || lineMentions(written).length > 0;

// A doubtful head's number may be a mention whose branch the reader split off (第1条の2 3日以内 →
// 第1条の23日), so it names every article with that number. Spans another of them holds are left out,
// as a run of branches (第1条の2, 第1条の3, …) would otherwise name each other over and over.
const widestSpans = (spans: Span[]): Span[] =>
  [...spans]
    .sort((one, other) => one.from - other.from || other.to - one.to)
    .reduce<{ kept: Span[]; reach: number }>(
      (walk, span) => {
        if (span.to <= walk.reach) return walk;
        walk.kept.push(span);
        return { kept: walk.kept, reach: span.to };
      },
      { kept: [], reach: -1 },
    ).kept;

// Past this many apart (a branch in each of many 附則), one span holding them all is named instead, so
// what each such head names stays small.
const MOST_SPANS_APART = 8;
const fewSpans = (spans: Span[]): Span[] => {
  const widest = widestSpans(spans);
  if (widest.length <= MOST_SPANS_APART) return widest;
  return [{ from: widest[0]?.from ?? 0, to: widest[widest.length - 1]?.to ?? 0 }];
};

// Worked out for every number at once, as each head would otherwise look through all the others.
const spansByNumber = new WeakMap<Reading, Map<number, Span[]>>();
const groupedSpans = (reading: Reading): Map<number, Span[]> => {
  const grouped = reading.heads.reduce((groups, head, index) => {
    const group = groups.get(head.number) ?? [];
    group.push(spanOfHead(reading, index));
    return groups.set(head.number, group);
  }, new Map<number, Span[]>());
  return new Map([...grouped].map(([number, spans]) => [number, fewSpans(spans)]));
};
const spansOfNumber = (reading: Reading, number: number): Span[] => {
  const grouped = spansByNumber.get(reading) ?? groupedSpans(reading);
  spansByNumber.set(reading, grouped);
  return (grouped.get(number) ?? []).map((span) => ({ ...span }));
};

const asMention = (reading: Reading, line: number): Span[][] => {
  const head = reading.heads[reading.headOf[line] ?? -1];
  if (head === undefined || head.line !== line || head.plain) return [];
  return [spansOfNumber(reading, head.number)];
};

const slotsOfText = (reading: Reading, line: number, text: string, written: string): Span[][] => [
  ...relativeSlots(reading, line, text),
  ...mentionSlots(reading, text),
  ...slot(isLeftover(text) || namesUnreadPlace(written), () => whole(reading)),
  ...slot(isRange(withoutArticleMentions(written)), () => whole(reading)),
];

// Words may be written with spaces inside them (次 に掲げる, か ら), so the line is read again with
// its spaces taken out; that reading alone could join numbers (第1条の2 3日), so both are kept.
const readSlots = (reading: Reading, articles: readonly Article[]): Span[][][] =>
  articles.map((article, line) => {
    const { text } = article;
    // A plain head's number opens its article, so it is no end of a range (第4条 申請日から30日…).
    const written =
      /^第/u.test(article.label) && !reading.plainHeads.has(line)
        ? `${article.label}${text}`
        : text;
    const joined = text.replace(/[\s\u3000]+/gu, "");
    const again =
      joined === text
        ? []
        : slotsOfText(reading, line, joined, written.replace(/[\s\u3000]+/gu, ""));
    const first = [...slotsOfText(reading, line, text, written), ...asMention(reading, line)];
    const seen = new Set(first.map((each) => JSON.stringify(each)));
    return [...first, ...again.filter((each) => !seen.has(JSON.stringify(each)))];
  });

// Where a line break is not proved to fall between sentences, or a head was missed, which article
// any line sits in is not proved: every line that refers to anything, and the lines on either side
// of such a break (a reference may be cut across them), name every line.
// A head the reader did not number hides which numbers repeat, so every numbered line may cite it.
const citing = (articles: readonly Article[], missed: readonly number[]): number[] =>
  missed.length === 0
    ? []
    : articles.flatMap(({ label }, line) => (/^第/u.test(label) ? [line] : []));

const uncertain = (reading: Reading, slots: Span[][][], lines: Set<number>): Span[][][] =>
  slots.map((each, line) => (each.length > 0 || lines.has(line) ? [whole(reading)] : []));

// A reference may be cut anywhere across lines a break may fall inside (次\n条, 第\n3条,
// 役員\nただ\nし), and a cut one need not name a line the reading knows, so the run is not read for
// slots: any shape of a reference word in it makes every line of it name any line. A number that
// opens a later line may be a cut mention too. The first line's number is left out only when it is
// a plain article number followed by words; a branch number (第３条の２ 万円の) or one followed by
// nothing or の (第1条の\n2に該当する者) may be a mention; 第1条 1）社員 opens its article.
const opensPlainArticle = ({ label, text }: Article): boolean =>
  !/の/u.test(label) && !/^[\s\u3000]*(?:$|の)/u.test(text);

const mayRefer = (articles: readonly Article[], run: readonly number[]): boolean =>
  run.length > 1 &&
  hasReferenceShape(
    run
      .map((line, index) => {
        const article = articles[line];
        if (article === undefined) return "";
        return (index > 0 || !opensPlainArticle(article)) && /^第/u.test(article.label)
          ? `${article.label}${article.text}`
          : article.text;
      })
      .join(""),
  );

// A head cut across lines a break may fall inside (第\n2条) is read from the line it starts on through
// the rest of its run, both with its branch and without (第\n2条の２項 may be 第2条 第2項).
const HEAD_AT = new RegExp(`第(${NUMBER})条(?:の(${NUMBER}))?`, "uy");
const writtenText = ({ label, text }: Article): string =>
  /^第/u.test(label) ? `${label}${text}` : text;

const keysAt = (joined: string, offset: number): string[] => {
  HEAD_AT.lastIndex = offset;
  const found = HEAD_AT.exec(joined);
  if (found === null) return [];
  const number = articleNumber(found[1] ?? "");
  return found[2] === undefined
    ? [`${number}の0`]
    : [`${number}の${articleNumber(found[2])}`, `${number}の0`];
};

// The run is joined once, and each line read from where it starts in the joined text.
const cutHeadKeys = (articles: readonly Article[], run: readonly number[]): string[][] => {
  const pieces = run.map((line) =>
    (articles[line] === undefined ? "" : writtenText(articles[line])).replace(/[\s\u3000]+/gu, ""),
  );
  const joined = pieces.join("");
  const offsets = pieces.reduce<number[]>((starts, piece, at) => {
    starts.push((starts[at - 1] ?? 0) + (pieces[at - 1]?.length ?? 0));
    return starts;
  }, []);
  return pieces.map((piece, at) =>
    piece.startsWith("第") ? keysAt(joined, offsets[at] ?? 0) : [],
  );
};

const headKeysOf = (articles: readonly Article[], breaks: readonly number[]): string[][] => {
  const keys = articles.map(({ label }) => {
    const key = headKey(label)?.join("の");
    return key === undefined ? [] : [key];
  });
  linesRunTogether(articles.length, breaks)
    .filter((run) => run.length > 1)
    .forEach((run) => {
      const cut = cutHeadKeys(articles, run);
      run.forEach((line, at) => keys[line]?.push(...(cut[at] ?? [])));
    });
  return keys;
};

// A 第N条 written on more than one line (第2条, 第二条, 第\n2条) may be a mention on all but one of
// them, and the reading cannot tell which, so each names every line.
const repeatedLabels = (articles: readonly Article[], breaks: readonly number[]): number[] => {
  const keys = headKeysOf(articles, breaks);
  const linesOf = keys.reduce((seen, each, line) => {
    each.forEach((key) => {
      const lines = seen.get(key) ?? new Set<number>();
      seen.set(key, lines.add(line));
    });
    return seen;
  }, new Map<string, Set<number>>());
  return keys.flatMap((each, line) =>
    each.some((key) => (linesOf.get(key)?.size ?? 0) > 1) ? [line] : [],
  );
};

// Each line's references: one slot per kind the words use (直前の行, 前項, 同条, 前各項, 前条, 前N条,
// 次項, 次の各号, 次条, 本条, in that order), then one per 第N条 mentioned, then one for words no rule
// reads, then one for a range, then one per 第N条 a doubtful head names when read as a mention, then
// the slots the reading with spaces taken out adds. When the structure is uncertain a line has one
// slot naming every line instead. A slot lists the lines it points to, empty when it names none.
export const lineReferences = (articles: readonly Article[]): Span[][][] => {
  const structure = articleStructure(articles);
  const doubtfulSections = new Set(
    structure.heads.flatMap((head) => (head.plain ? [] : [head.section])),
  );
  const plainHeads = new Set(structure.heads.flatMap((head) => (head.plain ? [head.line] : [])));
  // Only read when every break is proved to fall between sentences, so a paragraph number does
  // start one.
  const startsSentence = articles.map(
    (article, line) =>
      line === 0 || plainHeads.has(line) || /^[0-9０-９]+[\s\u3000]/u.test(article.text),
  );
  const reading: Reading = {
    ...structure,
    count: articles.length,
    doubtfulSections,
    plainHeads,
    startsSentence,
  };
  const slots = readSlots(reading, articles);
  const breaks = unprovenBreaks(articles);
  const missed = missedHeads(articles);
  // A number written twice (附則 starts the numbering again) may be a mention that moved the articles
  // after it, so it makes the structure uncertain even when every break is proved.
  const repeated = repeatedLabels(articles, breaks);
  const cut = cutLines(articles);
  if (breaks.length === 0 && missed.length === 0 && repeated.length === 0 && cut.size === 0)
    return slots;
  // A run holding such a line holds the rest of what it may say, so the whole run is doubted.
  const doubted = new Set([...missed, ...repeated, ...citing(articles, missed)]);
  const joined = linesRunTogether(articles.length, breaks).filter(
    (run) => mayRefer(articles, run) || run.some((line) => doubted.has(line)),
  );
  return uncertain(reading, slots, new Set([...joined.flat(), ...doubted, ...cut]));
};

// Which lines each line refers to (前項, 前条, 第N条, ただし…), so a change on one side reaches the other.
export const lineDependencies = (articles: readonly Article[]): Span[][] =>
  lineReferences(articles).map((slots) => slots.flat());
