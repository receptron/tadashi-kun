import type { Article } from "./articles.js";
import { articleStructure, type Structure } from "./articleHeads.js";
import type { Span } from "./lineDependencies.js";

// Where each line and head sits: its section, its article, and the widest article it may sit in.
export type Reading = Structure & {
  count: number;
  doubtfulSections: Set<number>;
  plainHeads: Set<number>;
  // A sentence starts on the line (a plain head, or a paragraph number), so 同条 on it
  // looks back within the line only; a sentence may run on past a 。 inside brackets.
  startsSentence: boolean[];
};

export const readingOf = (articles: readonly Article[]): Reading => {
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
  return {
    ...structure,
    count: articles.length,
    doubtfulSections,
    plainHeads,
    startsSentence,
  };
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
export const spanOfHead = (reading: Reading, index: number): Span => {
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

export const sectionSpan = (reading: Reading, line: number): Span => ({
  ...(placesOf(reading).sections[line] ?? { from: line, to: line }),
});

// The article a line sits in, or its section when no article has begun there yet.
export const placeOf = (reading: Reading, line: number): Span => {
  const head = reading.headOf[line];
  return head === null || head === undefined
    ? sectionSpan(reading, line)
    : spanOfHead(reading, head);
};

export const widestPlace = (reading: Reading, line: number): Span => ({
  ...(placesOf(reading).widest[line] ?? sectionSpan(reading, line)),
});

// Spans another of them holds are left out, as a run of branches (第1条の2, 第1条の3, …) naming every
// article with their number would otherwise name each other over and over.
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
export const spansOfNumber = (reading: Reading, number: number): Span[] => {
  const grouped = spansByNumber.get(reading) ?? groupedSpans(reading);
  spansByNumber.set(reading, grouped);
  return (grouped.get(number) ?? []).map((span) => ({ ...span }));
};

// In a section with a doubtful head, a line's article starts at the plain head before it or at a
// doubtful head after that one, up to the line. So the articles before it start no earlier than the
// plain heads before that plain head, and the one after it ends no later than the article of the plain
// head after it.
type PlainOrder = { lines: number[]; rank: Map<number, number> };
const knownOrders = new WeakMap<Reading, PlainOrder>();
const plainOrder = (reading: Reading): PlainOrder => {
  const known = knownOrders.get(reading);
  if (known !== undefined) return known;
  const lines = [...reading.plainHeads].sort((one, other) => one - other);
  const built = { lines, rank: new Map(lines.map((line, index) => [line, index])) };
  knownOrders.set(reading, built);
  return built;
};

export const articlesBefore = (reading: Reading, line: number, count: number | "all"): Span[] => {
  const { sections, widest } = placesOf(reading);
  const sectionFrom = sections[line]?.from ?? 0;
  const start = widest[line]?.from ?? line;
  const { lines, rank } = plainOrder(reading);
  const at = rank.get(start);
  const back = count === "all" || at === undefined ? undefined : lines[at - count];
  const from = back !== undefined && back >= sectionFrom ? back : sectionFrom;
  // The line's article starts at a head no later than the last one at or before it.
  const to = (reading.heads[reading.headOf[line] ?? -1]?.line ?? line) - 1;
  return from <= to ? [{ from, to }] : [];
};

export const articleAfter = (reading: Reading, line: number): Span[] => {
  const { sections, widest } = placesOf(reading);
  const sectionTo = sections[line]?.to ?? line;
  const next = (widest[line]?.to ?? line) + 1;
  const to = next <= sectionTo ? (widest[next]?.to ?? sectionTo) : sectionTo;
  // The next article starts at a head, the first after the line at the earliest.
  const following = reading.heads[(reading.headOf[line] ?? -1) + 1];
  const from = following === undefined || following.line > sectionTo ? to + 1 : following.line;
  return from <= to ? [{ from, to }] : [];
};

// The numbers of every head a line's article may start at; past a few, none is told apart.
const grown = (numbers: number[] | null, here: number[]): number[] | null => {
  if (numbers === null) return null;
  const all = [...new Set([...numbers, ...here])];
  return all.length > MOST_SPANS_APART ? null : all;
};

const knownStarts = new WeakMap<Reading, (number[] | null)[]>();
const startNumbers = (reading: Reading): (number[] | null)[] => {
  const known = knownStarts.get(reading);
  if (known !== undefined) return known;
  const built = placesOf(reading).widest.reduce<(number[] | null)[]>((found, place, line) => {
    const head = reading.heads[reading.headOf[line] ?? -1];
    const here = head !== undefined && head.line === line ? [head.number] : [];
    const earlier = place.from < line ? found[line - 1] : [];
    found.push(grown(earlier === undefined ? [] : earlier, here));
    return found;
  }, []);
  knownStarts.set(reading, built);
  return built;
};

const spansBySectionNumber = new WeakMap<Reading, Map<string, Span[]>>();
const sectionGroups = (reading: Reading): Map<string, Span[]> => {
  const grouped = reading.heads.reduce((groups, head, index) => {
    const key = `${head.section}:${head.number}`;
    const group = groups.get(key) ?? [];
    group.push(spanOfHead(reading, index));
    return groups.set(key, group);
  }, new Map<string, Span[]>());
  return new Map([...grouped].map(([key, spans]) => [key, fewSpans(spans)]));
};
const spansInSection = (reading: Reading, section: number, number: number): Span[] => {
  const grouped = spansBySectionNumber.get(reading) ?? sectionGroups(reading);
  spansBySectionNumber.set(reading, grouped);
  return (grouped.get(`${section}:${number}`) ?? []).map((span) => ({ ...span }));
};

// 前条・次条 by number: an article of the section whose number is one less (more) than that of any
// head the line's article may start at.
export const besideByStartNumber = (reading: Reading, line: number, offset: number): Span[] => {
  const numbers = startNumbers(reading)[line];
  if (numbers === null || numbers === undefined) return [sectionSpan(reading, line)];
  const section = reading.sectionOf[line] ?? 0;
  return numbers.flatMap((number) => spansInSection(reading, section, number + offset));
};

// Whether the line's article is known to start within its section: a plain head comes before it.
export const startsInSection = (reading: Reading, line: number): boolean =>
  reading.plainHeads.has(placesOf(reading).widest[line]?.from ?? -1);
