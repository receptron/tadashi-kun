import {
  articleMentions,
  articleOfLabel,
  lineMentions,
  lineOfLabel,
  unreadableReference,
  withoutExcerpts,
} from "./lineMentions.js";
import { renderedLine, splitArticles, type Article } from "./articles.js";
import type { Span } from "./lineDependencies.js";
import { lineDigest, lineMarks } from "./lineMarks.js";
import type { Formalization, Rule } from "./schema.js";
import type { Answer, LineMark } from "./state.js";

export type Carried = {
  answers: Answer[];
  formalization: Formalization;
  redo: Article[];
  removed: string[];
};

export type CarryOver = { ok: true; carried: Carried } | { ok: false; reason: string };

export type SavedWork = {
  lines?: LineMark[] | undefined;
  answers: Answer[];
  formalization: Formalization | null;
};

type Lines = { old: LineMark[]; current: LineMark[]; articles: readonly Article[] };

// Only a text that occurs once before and once now pairs, so two equal lines never swap their work.
type Pairing = {
  lines: Lines;
  oldToNew: Map<number, number>;
  newToOld: Map<number, number>;
  // Current lines to read again; it only grows, until nothing more joins it.
  redo: Set<number>;
  dependencies: Span[][];
  references: Span[][][];
  oldByLabel: Map<string, number[]>;
  oldByDigest: Map<string, number[]>;
  origins: Map<Rule, Origins>;
  sentences: { old: number[][]; current: number[][] };
};

class Refusal extends Error {}

// An item's mark (①, 1.) and a 第N条 are written in the text, so they are compared too; only the
// line number, which is not written, is left out. Text alone cannot tell renumbering from an edited
// number (「第6条 違反者には」 → 「第5条 違反者には」), so a line whose 第N条 changed is read again.
const ITEM_LABEL = /^(.*)（[0-9]+行目）$/;
const pairKeys = (marks: readonly LineMark[]): string[] =>
  marks.map((mark) => {
    const item = ITEM_LABEL.exec(mark.label)?.[1] ?? "";
    const article = mark.label.startsWith("第") ? mark.label : "";
    return `${item}\u0000${article}\u0000${mark.digest}`;
  });

const countOf = (keys: readonly string[]): Map<string, number> =>
  keys.reduce(
    (counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1),
    new Map<string, number>(),
  );

const pairLines = (lines: Lines): Map<number, number> => {
  const [oldKeys, newKeys] = [pairKeys(lines.old), pairKeys(lines.current)];
  const [oldCounts, newCounts] = [countOf(oldKeys), countOf(newKeys)];
  const newIndex = new Map(newKeys.map((key, index) => [key, index]));
  const pairs = oldKeys.flatMap((key, index): [number, number][] =>
    oldCounts.get(key) === 1 && newCounts.get(key) === 1 ? [[index, newIndex.get(key) ?? -1]] : [],
  );
  return new Map(pairs);
};

const unpairedNew = (pairing: Pairing): number[] =>
  pairing.lines.current.flatMap((_, index) => (pairing.newToOld.has(index) ? [] : [index]));

const unpairedOld = (pairing: Pairing): LineMark[] =>
  pairing.lines.old.filter((_, index) => !pairing.oldToNew.has(index));

const sameDigests = (lines: Lines): boolean =>
  lines.old.length === lines.current.length &&
  pairKeys(lines.old).join("\n") === pairKeys(lines.current).join("\n");

const keptOrder = (pairing: Pairing): boolean => {
  const order = [...pairing.oldToNew.entries()].sort(([a], [b]) => a - b).map(([, next]) => next);
  return order.every((next, index) => index === 0 || (order[index - 1] ?? -1) < next);
};

const refuseWholeRedo = (pairing: Pairing): void => {
  if (sameDigests(pairing.lines)) throw new Refusal("行の文は変わらず、並び方だけが変わったため");
  if (pairing.oldToNew.size === 0) throw new Refusal("変わっていない行が一つもないため");
  if (!keptOrder(pairing)) throw new Refusal("変わっていない行の並び順が変わったため");
};

// Checked once the redo set is settled, so a definition reached through its sentence counts too.
const refuseChangedDefinition = (pairing: Pairing): void => {
  const reread = [...pairing.redo].some((index) => pairing.lines.current[index]?.defines === true);
  const lost = pairing.lines.old.some(
    (mark, index) => mark.defines === true && !isKept(pairing, index),
  );
  if (reread || lost) throw new Refusal("言葉を定めたり範囲を決めたりする文が変わったため");
};

const indexBy = (marks: readonly LineMark[], key: (mark: LineMark) => string) =>
  marks.reduce((byKey, mark, index) => {
    const found = byKey.get(key(mark));
    if (found === undefined) byKey.set(key(mark), [index]);
    else found.push(index);
    return byKey;
  }, new Map<string, number[]>());

const oldIndexesOf = (pairing: Pairing, label: string): number[] =>
  pairing.oldByLabel.get(label.trim()) ?? [];

const isKept = (pairing: Pairing, oldIndex: number): boolean => {
  const next = pairing.oldToNew.get(oldIndex);
  return next !== undefined && !pairing.redo.has(next);
};

const redoOld = (pairing: Pairing, oldIndexes: readonly number[]): void => {
  oldIndexes.forEach((index) => {
    const next = pairing.oldToNew.get(index);
    if (next !== undefined) pairing.redo.add(next);
  });
};

// The one current label all these old lines now carry, or null when they do not agree.
const newLabelFor = (pairing: Pairing, oldIndexes: readonly number[]): string | null => {
  const labels = new Set(
    oldIndexes.map((index) => {
      const next = pairing.oldToNew.get(index);
      return next === undefined ? null : (pairing.lines.current[next]?.label ?? null);
    }),
  );
  const [only] = [...labels];
  return labels.size === 1 && only !== undefined ? only : null;
};

const componentsOf = (source: string): string[] =>
  source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");

// A source part as the model may have copied it: bare, with its 第N条, or as the prompt showed the
// line (「2行目 に支給する。」), whose label is then one of the saved labels.
const textOf = (pairing: Pairing, component: string): string => {
  const space = component.search(/\s/);
  const shownLabel = space > 0 ? component.slice(0, space) : "";
  if (pairing.oldByLabel.has(shownLabel)) return component.slice(space).trim();
  return splitArticles(component)[0]?.text ?? component;
};

const matchesOf = (pairing: Pairing, component: string): number[] => {
  const read = textOf(pairing, component);
  const digests = [...new Set([component, read].map(lineDigest))];
  return digests.flatMap((digest) => pairing.oldByDigest.get(digest) ?? []);
};

type Origins = { lines: number[]; bySource: number[] };

// The lines a rule was made from: its label's lines and every line its source text came from.
// A source part found on no line means part of the rule came from somewhere it cannot follow.
const placedOrigins = (pairing: Pairing, rule: Rule): Origins => {
  const components = componentsOf(rule.source);
  const matches = components.map((component) => matchesOf(pairing, component));
  if (components.length === 0 || matches.some((found) => found.length === 0))
    throw new Refusal(`規則 ${rule.id} の原文が、どの行から来たか分からないため`);
  const bySource = [...new Set(matches.flat())];
  const lines = [...new Set([...oldIndexesOf(pairing, rule.article), ...bySource])];
  return { lines, bySource };
};

const originsOf = (pairing: Pairing, rule: Rule): Origins => {
  const known = pairing.origins.get(rule);
  if (known !== undefined) return known;
  const found = placedOrigins(pairing, rule);
  pairing.origins.set(rule, found);
  return found;
};

// A part copied exactly as a line's text stays; a part written with a number is rewritten with the
// number its line has now, or without one when it could be more than one line.
const currentPart = (pairing: Pairing, component: string): string => {
  if (pairing.oldByDigest.has(lineDigest(component))) return component;
  const text = textOf(pairing, component);
  const found = pairing.oldByDigest.get(lineDigest(text)) ?? [];
  const next = found.length === 1 ? pairing.oldToNew.get(found[0] ?? -1) : undefined;
  const line = next === undefined ? undefined : pairing.lines.articles[next];
  return line === undefined ? text : renderedLine(line);
};

const currentSource = (pairing: Pairing, source: string): string =>
  componentsOf(source)
    .map((component) => currentPart(pairing, component))
    .join("\n");

const relabeled = (pairing: Pairing, rule: Rule, origins: Origins): Rule | null => {
  const byLabel = oldIndexesOf(pairing, rule.article);
  const article = newLabelFor(pairing, byLabel.length > 0 ? byLabel : origins.bySource);
  if (article === null) return null;
  const source = currentSource(pairing, rule.source);
  return article === rule.article && source === componentsOf(rule.source).join("\n")
    ? rule
    : { ...rule, article, source };
};

// Nothing may be added between the lines a rule's source spans, or the rule may no longer say it.
const keptTogether = (pairing: Pairing, oldIndexes: readonly number[]): boolean => {
  const sorted = [...oldIndexes].sort((a, b) => a - b);
  const first = sorted[0] ?? 0;
  const start = pairing.oldToNew.get(first) ?? -1;
  return sorted.every((index) => pairing.oldToNew.get(index) === start + (index - first));
};

// A rule survives only when every line it came from survives and its label still names one place.
const keptRule = (pairing: Pairing, rule: Rule): Rule | null => {
  const origins = originsOf(pairing, rule);
  const intact =
    origins.lines.every((index) => isKept(pairing, index)) &&
    keptTogether(pairing, origins.bySource);
  const kept = intact ? relabeled(pairing, rule, origins) : null;
  if (kept === null) redoOld(pairing, origins.lines);
  return kept;
};

// A question can carry 「（2つ目の第1条）」 to tell same-numbered lines apart; it is not the person's words.
const SAME_LABEL_NOTE = /（[0-9]+つ目の[^）]+）/g;

// A person's words naming a line are not rewritten. The answer stays only while every line they may
// name is kept where it was. A 第N条 names its whole article (its heading and the lines up to the next
// 第N条), which must stay whole and in order; a 第N条 the old text did not have names something
// outside it. A line number no label carries, and a reference that cannot be followed, re-ask it.
// An article's lines, from its heading up to (not including) the end.
type LineRun = { start: number; end: number };
type MentionIndex = { byArticle: Map<string, LineRun[]>; byLine: Map<number, number[]> };
const mentionIndexes = new WeakMap<Pairing, MentionIndex>();

const isArticleLine = (mark: LineMark | undefined): boolean =>
  mark?.label.startsWith("第") === true;

// A branch head (第3条の2 要件…) may be words after a mention (第3条の2つの要件), so it ends no article.
const endsArticle = (mark: LineMark): boolean =>
  isArticleLine(mark) && articleOfLabel(mark.label)?.includes("の") !== true;

// For each line, where the next 第N条 without a branch after it starts (or the end of the text).
const nextArticleStarts = (marks: readonly LineMark[]): number[] =>
  marks.reduceRight<{ starts: number[]; next: number }>(
    ({ starts, next }, mark, index) => {
      starts[index] = next;
      return { starts, next: endsArticle(mark) ? index : next };
    },
    { starts: [], next: marks.length },
  ).starts;

const spansByArticle = (marks: readonly LineMark[]): Map<string, LineRun[]> => {
  const ends = nextArticleStarts(marks);
  return marks.reduce((spans, mark, index) => {
    const article = articleOfLabel(mark.label);
    if (article === null) return spans;
    const span = { start: index, end: ends[index] ?? marks.length };
    const known = spans.get(article);
    if (known === undefined) return spans.set(article, [span]);
    known.push(span);
    return spans;
  }, new Map<string, LineRun[]>());
};

const linesByNumber = (marks: readonly LineMark[]): Map<number, number[]> =>
  marks.reduce((groups, mark, index) => {
    const line = lineOfLabel(mark.label);
    if (line === null) return groups;
    const group = groups.get(line);
    if (group === undefined) return groups.set(line, [index]);
    group.push(index);
    return groups;
  }, new Map<number, number[]>());

const mentionIndex = (pairing: Pairing): MentionIndex => {
  const known = mentionIndexes.get(pairing);
  if (known !== undefined) return known;
  const built = {
    byArticle: spansByArticle(pairing.lines.old),
    byLine: linesByNumber(pairing.lines.old),
  };
  mentionIndexes.set(pairing, built);
  return built;
};

const keptInPlace = (pairing: Pairing, oldIndex: number, sameLabel: (label: string) => boolean) => {
  const next = pairing.oldToNew.get(oldIndex);
  const label = next === undefined ? undefined : pairing.lines.current[next]?.label;
  return isKept(pairing, oldIndex) && label !== undefined && sameLabel(label);
};

// A wrapped line can begin with 第N条 (「…手続は、」「第1条に準ずる。」): the sentence before it is still
// open and the text after the number goes on with a particle. Such a 第N条 is no clear end of an article.
// The particle may come after a paragraph or item number (「第1条第2項に準ずる。」); a line ending in 、
// before it is wrapped whatever follows.
const GOES_ON =
  /^(?:[\s\u3000]*の?[\s\u3000]*第?[\s\u3000]*[0-9０-９一二三四五六七八九十]+[\s\u3000]*[項号])*[\s\u3000]*[にのをでとがはもへ、。]/;
const OPEN_CLAUSE = /[、，,][\s\u3000]*$/;

const wrappedInto = (pairing: Pairing, last: number, next: number): boolean =>
  pairing.lines.old[last]?.continues === true &&
  (OPEN_CLAUSE.test(pairing.lines.articles[next - 1]?.text ?? "") ||
    GOES_ON.test(pairing.lines.articles[next]?.text ?? ""));

// The heading keeps its number, every line is kept in the same order, and nothing joins the article.
const spanStays = (pairing: Pairing, span: LineRun, article: string): boolean => {
  if (!keptInPlace(pairing, span.start, (label) => articleOfLabel(label) === article)) return false;
  const start = pairing.oldToNew.get(span.start) ?? -1;
  const length = span.end - span.start;
  const inOrder = Array.from({ length }, (_, offset) => span.start + offset).every(
    (index, offset) => isKept(pairing, index) && pairing.oldToNew.get(index) === start + offset,
  );
  const end = start + length;
  const next = pairing.lines.current[end];
  if (next === undefined) return inOrder;
  return inOrder && endsArticle(next) && !wrappedInto(pairing, span.end - 1, end);
};

const articleStays = (pairing: Pairing, candidates: readonly string[]): boolean =>
  candidates.every((mention) =>
    (mentionIndex(pairing).byArticle.get(mention) ?? []).every((span) =>
      spanStays(pairing, span, mention),
    ),
  );

const lineStays = (pairing: Pairing, line: number): boolean => {
  const olds = mentionIndex(pairing).byLine.get(line);
  return (
    olds !== undefined &&
    olds.every((index) => keptInPlace(pairing, index, (label) => lineOfLabel(label) === line))
  );
};

// A quotation may leave out a parenthetical or spaces; what is left must still be the line's own words.
const ASIDES = /（[^（）]*）|\([^()]*\)|[\s\u3000]/g;
const ASIDE = /（[^（）]*）|\([^()]*\)/g;
const bare = (text: string): string => text.replace(ASIDES, "");
const unspaced = (text: string): string => text.replace(/[\s\u3000]/g, "");

const excerptOf = (pairing: Pairing, oldLines: readonly number[]) => {
  const texts = oldLines.flatMap((index) => {
    const next = pairing.oldToNew.get(index);
    const line = next === undefined ? undefined : pairing.lines.articles[next];
    return line === undefined ? [] : [line.text];
  });
  // An aside may be left out of a quotation, but an aside in it must be the line's own.
  return (quoted: string): boolean => {
    const words = bare(quoted);
    const asides = (quoted.match(ASIDE) ?? []).map(unspaced);
    const exact = unspaced(quoted);
    if (exact !== "" && texts.some((text) => unspaced(text).includes(exact))) return true;
    return (
      words !== "" &&
      texts.some(
        (text) =>
          bare(text).includes(words) && asides.every((aside) => unspaced(text).includes(aside)),
      )
    );
  };
};

const namesMovedLine = (pairing: Pairing, answer: Answer, oldLines: readonly number[]): boolean =>
  [answer.question.replace(SAME_LABEL_NOTE, ""), answer.answer]
    .map((text) => withoutExcerpts(text, excerptOf(pairing, oldLines)))
    // Words may be written with spaces inside them (２行 目, 次 二 条), so they are read both ways.
    .flatMap((text) => (unspaced(text) === text ? [text] : [text, unspaced(text)]))
    .some(
      (text) =>
        unreadableReference(text) ||
        !articleMentions(text).every((candidates) => articleStays(pairing, candidates)) ||
        !lineMentions(text).every((line) => lineStays(pairing, line)),
    );

const answerLines = (pairing: Pairing, answer: Answer): number[] =>
  answer.articles.flatMap((label) => {
    const found = oldIndexesOf(pairing, label);
    if (found.length === 0)
      throw new Refusal(`答え ${answer.questionId} がどの行についてのものか分からないため`);
    return found;
  });

// An answer about a line read again is asked again, and every line it spoke for is read with it.
const keptAnswer = (pairing: Pairing, answer: Answer): Answer | null => {
  const lines = answerLines(pairing, answer);
  const articles = answer.articles.map((label) =>
    newLabelFor(pairing, oldIndexesOf(pairing, label)),
  );
  const intact =
    lines.every((index) => isKept(pairing, index)) && !namesMovedLine(pairing, answer, lines);
  if (intact && articles.every((label): label is string => label !== null))
    return { ...answer, articles };
  redoOld(pairing, lines);
  return null;
};

const linesByLabel = (pairing: Pairing): Map<string, number[]> =>
  indexBy(pairing.lines.current, (mark) => mark.label);

// Lines sharing a label are asked about and answered together, so they are read again together.
const spreadOverLabels = (pairing: Pairing): void => {
  linesByLabel(pairing).forEach((indexes) => {
    const oldLabels = new Set(
      indexes.map((index) => pairing.lines.old[pairing.newToOld.get(index) ?? -1]?.label),
    );
    if (oldLabels.size > 1 || indexes.some((index) => pairing.redo.has(index)))
      indexes.forEach((index) => pairing.redo.add(index));
  });
};

// The lines of each sentence, a sentence running on until a line ends with 。.
const sentencesOf = (marks: readonly LineMark[]): number[][] =>
  marks.reduce<number[][]>((sentences, mark, index) => {
    const open = index > 0 && marks[index - 1]?.continues === true;
    const last = sentences[sentences.length - 1];
    if (open && last !== undefined) last.push(index);
    else sentences.push([index]);
    return sentences;
  }, []);

// A sentence is read whole: one changed line, before or now, sends every line of it back.
const spreadOverSentences = (pairing: Pairing): void => {
  pairing.sentences.current.forEach((sentence) => {
    if (sentence.some((index) => pairing.redo.has(index)))
      sentence.forEach((index) => pairing.redo.add(index));
  });
  pairing.sentences.old.forEach((sentence) => {
    if (sentence.some((index) => !isKept(pairing, index))) redoOld(pairing, sentence);
  });
};

const indexesIn = (span: Span): number[] =>
  Array.from({ length: span.to - span.from + 1 }, (_, offset) => span.from + offset);

// A span still says the same thing when its lines sit at the same distance as before, with nothing
// added or removed inside it or right after it. Many lines check the same span (a doubtful text
// names its whole), so both halves are remembered: the pairing does not change while lines spread,
// and lines are only ever added to redo, so a span once found holding one always holds one.
const shiftedSpans = new WeakMap<Pairing, Map<string, boolean>>();
const linesKeptShifted = (pairing: Pairing, shift: number, span: Span): boolean => {
  const known = shiftedSpans.get(pairing) ?? new Map<string, boolean>();
  shiftedSpans.set(pairing, known);
  const key = `${shift}:${span.from}-${span.to}`;
  const found = known.get(key);
  if (found !== undefined) return found;
  const shifted = indexesIn(span).every((line) => pairing.newToOld.get(line) === line + shift);
  known.set(key, shifted);
  return shifted;
};

// A span maps to true once it holds a line read again, or to the size redo had when it held none.
const rereadSpans = new WeakMap<Pairing, Map<string, true | number>>();
const holdsReread = (pairing: Pairing, span: Span): boolean => {
  const known = rereadSpans.get(pairing) ?? new Map<string, true | number>();
  rereadSpans.set(pairing, known);
  const key = `${span.from}-${span.to}`;
  const found = known.get(key);
  if (found === true) return true;
  if (found === pairing.redo.size) return false;
  const holds = indexesIn(span).some((line) => pairing.redo.has(line));
  known.set(key, holds ? true : pairing.redo.size);
  return holds;
};

const spanHolds = (pairing: Pairing, index: number, span: Span): boolean => {
  const at = pairing.newToOld.get(index);
  if (at === undefined) return false;
  const after = span.to + 1;
  const endHolds =
    after < pairing.lines.current.length
      ? !pairing.newToOld.has(after) || pairing.newToOld.get(after) === at + (after - index)
      : at + (span.to - index) === pairing.lines.old.length - 1;
  return linesKeptShifted(pairing, at - index, span) && !holdsReread(pairing, span) && endHolds;
};

const redoesEverything = (pairing: Pairing): boolean =>
  pairing.redo.size === pairing.lines.current.length;

// Once every line is read again nothing more can be added, so the walk stops there; a line read
// again that names the whole text adds every line at once instead of span by span.
const spreadOverReferences = (pairing: Pairing): void => {
  const last = pairing.lines.current.length - 1;
  pairing.dependencies.some((spans, index) => {
    const reread = pairing.redo.has(index);
    spans.forEach((span) => {
      if (reread && span.from <= 0 && span.to >= last)
        indexesIn({ from: 0, to: last }).forEach((line) => pairing.redo.add(line));
      else if (reread) indexesIn(span).forEach((line) => pairing.redo.add(line));
      else if (!spanHolds(pairing, index, span)) pairing.redo.add(index);
    });
    return redoesEverything(pairing);
  });
};

type Kept = { rules: Rule[]; answers: Answer[] };

const keepAll = (pairing: Pairing, saved: SavedWork, formalization: Formalization): Kept => {
  const rules = formalization.rules.flatMap((rule) => keptRule(pairing, rule) ?? []);
  const answers = saved.answers.flatMap((answer) =>
    answer.articles.length === 0 ? [answer] : (keptAnswer(pairing, answer) ?? []),
  );
  return { rules, answers };
};

const oldTargetsOf = (pairing: Pairing, mark: LineMark): number[] => {
  const last = pairing.lines.old.length - 1;
  return (mark.leansOn ?? [])
    .flat()
    .flatMap((span) => indexesIn({ from: span.from, to: Math.min(span.to, last) }));
};

const movedIndexes = (pairing: Pairing, span: Span): (number | undefined)[] => {
  const last = pairing.lines.old.length - 1;
  return indexesIn({ from: span.from, to: Math.min(span.to, last) }).map((index) =>
    pairing.oldToNew.get(index),
  );
};

const sameIndexes = (before: (number | undefined)[], now: number[]): boolean =>
  before.length === now.length && before.every((index, position) => index === now[position]);

// Many lines name the same spans (every line of a doubtful text names the whole of it), and the
// answer depends only on the two spans and the pairing, so it is worked out once per pair of spans.
const movedSpans = new WeakMap<Pairing, Map<string, boolean>>();
const sameSpan = (pairing: Pairing, span: Span, current: Span): boolean => {
  const known = movedSpans.get(pairing) ?? new Map<string, boolean>();
  movedSpans.set(pairing, known);
  const key = `${span.from}-${span.to}>${current.from}-${current.to}`;
  const found = known.get(key);
  if (found !== undefined) return found;
  const same = sameIndexes(movedIndexes(pairing, span), indexesIn(current));
  known.set(key, same);
  return same;
};

// A slot lists every place its words may point to; it holds when each place is the same lines.
const sameReference = (pairing: Pairing, before: readonly Span[], now: readonly Span[]): boolean =>
  before.length === now.length &&
  before.every((span, place) => {
    const current = now[place];
    return current !== undefined && sameSpan(pairing, span, current);
  });

// A kept line has the same words, so the same reference slots; it keeps its reading only when every
// slot names the same lines as before, "none" included. Anything else is read again.
const lostTarget = (pairing: Pairing, oldIndex: number, mark: LineMark): boolean => {
  if (mark.leansOn === undefined) return false;
  const now = pairing.references[pairing.oldToNew.get(oldIndex) ?? -1] ?? [];
  if (now.length !== mark.leansOn.length) return true;
  return mark.leansOn.some(
    (before, position) => !sameReference(pairing, before, now[position] ?? []),
  );
};

// A line read again or gone may no longer point where it did (前条の規定にかかわらず taken out), so
// what it pointed at before is read again too. A save from before this was recorded has no leansOn.
const spreadOverOldReferences = (pairing: Pairing): void => {
  pairing.lines.old.some((mark, index) => {
    if (mark.leansOn !== undefined && mark.leansOn.length > 0 && !isKept(pairing, index))
      redoOld(pairing, oldTargetsOf(pairing, mark));
    return redoesEverything(pairing);
  });
};

// Depends only on how lines paired, not on what is read again, so it is decided once.
const redoLinesThatLostTargets = (pairing: Pairing): void => {
  pairing.lines.old.forEach((mark, index) => {
    if (pairing.oldToNew.has(index) && lostTarget(pairing, index, mark)) redoOld(pairing, [index]);
  });
};

// Line-to-line spreading repeats on its own first, since it is cheap and a chain moves one step a pass.
const spreadOverLines = (pairing: Pairing): void => {
  const before = pairing.redo.size;
  spreadOverLabels(pairing);
  spreadOverSentences(pairing);
  spreadOverReferences(pairing);
  spreadOverOldReferences(pairing);
  if (pairing.redo.size !== before) spreadOverLines(pairing);
};

// Dropping one thing can make another line be read again, so this repeats until nothing more moves.
const settle = (pairing: Pairing, saved: SavedWork, formalization: Formalization): Kept => {
  spreadOverLines(pairing);
  const before = pairing.redo.size;
  const kept = keepAll(pairing, saved, formalization);
  return pairing.redo.size === before ? kept : settle(pairing, saved, formalization);
};

const LIMITATION_LABEL = /^\s*([^:：\s]+)\s*[:：]/;
// The same numbers splitArticles gives a line: 第N条 (with の N), N行目, or an item's 1.（N行目）.
const LINE_HEAD =
  "第[0-9０-９〇一二三四五六七八九十百千]+条(?:の[0-9０-９一二三四五六七八九十]+)?|[0-9０-９]+行目|(?:[(（][0-9０-９]+[)）]|[^\\s（(]+?)（[0-9０-９]+行目）";
const LIMITATION_ARTICLE = new RegExp(`^\\s*(${LINE_HEAD})`);

// 「第2条の一部は」 starts with 第2条, not a 第2条の1 the text never had.
const BRANCH = /の[^の]*$/;
const savedLabel = (pairing: Pairing, written: string | undefined): string | undefined => {
  if (written === undefined || oldIndexesOf(pairing, written).length > 0) return written;
  const base = written.replace(BRANCH, "");
  return base !== written && oldIndexesOf(pairing, base).length > 0 ? base : written;
};

// A note naming a line that is gone is dropped; one naming something else, such as 全体, is kept.
const keptLimitation = (pairing: Pairing, limitation: string): string | null => {
  const prefix = savedLabel(pairing, LIMITATION_ARTICLE.exec(limitation)?.[1]);
  const label = prefix ?? LIMITATION_LABEL.exec(limitation)?.[1];
  if (label === undefined) return limitation;
  const olds = oldIndexesOf(pairing, label);
  if (olds.length === 0) return prefix === undefined ? limitation : null;
  const next = newLabelFor(pairing, olds);
  const intact = next !== null && olds.every((index) => isKept(pairing, index));
  return intact ? limitation.replace(label, next) : null;
};

const predicatesOf = (formalization: Pick<Formalization, "rules" | "assumptions">): Set<string> =>
  new Set(
    [
      ...formalization.rules.flatMap((rule) => [...rule.when, ...rule.then.literals]),
      ...formalization.assumptions.flatMap((assumption) => assumption.literals),
    ].map((literal) => literal.predicate),
  );

// Every example situation is kept: dropping one could hide a contradiction it showed, and keeping
// an old one can only show a conflict the kept rules really have.
const keptFormalization = (
  pairing: Pairing,
  saved: Formalization,
  rules: Rule[],
): Formalization => {
  const used = predicatesOf({ rules, assumptions: saved.assumptions });
  return {
    entity: saved.entity,
    predicates: saved.predicates.filter((predicate) => used.has(predicate.id)),
    rules,
    assumptions: saved.assumptions,
    limitations: saved.limitations.flatMap((line) => keptLimitation(pairing, line) ?? []),
  };
};

const startPairing = (old: LineMark[], articles: readonly Article[]): Pairing => {
  const lines = { old, current: lineMarks(articles), articles };
  const oldToNew = pairLines(lines);
  const newToOld = new Map([...oldToNew].map(([from, to]) => [to, from]));
  const redo = new Set<number>();
  const pairing = {
    lines,
    oldToNew,
    newToOld,
    redo,
    dependencies: lines.current.map((mark) => (mark.leansOn ?? []).flat()),
    references: lines.current.map((mark) => mark.leansOn ?? []),
    oldByLabel: indexBy(old, (mark) => mark.label),
    oldByDigest: indexBy(old, (mark) => mark.digest),
    origins: new Map<Rule, Origins>(),
    sentences: { old: sentencesOf(old), current: sentencesOf(lines.current) },
  };
  unpairedNew(pairing).forEach((index) => redo.add(index));
  redoLinesThatLostTargets(pairing);
  return pairing;
};

// Reading every line again, or keeping nothing, is a full restart and goes through its own checks.
const refuseNothingKept = (pairing: Pairing, saved: SavedWork, kept: Kept): void => {
  if (pairing.redo.size === pairing.lines.current.length)
    throw new Refusal("確かめ直す行が全部の行になったため");
  const hadWork = saved.answers.length > 0 || (saved.formalization?.rules.length ?? 0) > 0;
  if (hadWork && kept.answers.length === 0 && kept.rules.length === 0)
    throw new Refusal("使い回せる答えも規則も残らないため");
};

const carriedFrom = (pairing: Pairing, saved: SavedWork, formalization: Formalization): Carried => {
  const kept = settle(pairing, saved, formalization);
  refuseChangedDefinition(pairing);
  refuseNothingKept(pairing, saved, kept);
  const redo = [...pairing.redo].sort((a, b) => a - b);
  return {
    answers: kept.answers,
    formalization: keptFormalization(pairing, formalization, kept.rules),
    redo: redo.flatMap((index) => pairing.lines.articles[index] ?? []),
    removed: [...new Set(unpairedOld(pairing).map((mark) => mark.label))],
  };
};

// What of the saved work still holds for the current lines, and which lines must be read again;
// anything it cannot place for certain makes the whole document be read again instead.
export const carryOver = (saved: SavedWork, articles: readonly Article[]): CarryOver => {
  if (saved.lines === undefined) return { ok: false, reason: "前の版の保存ファイルのため" };
  if (saved.formalization === null) return { ok: false, reason: "論理式がまだないため" };
  try {
    const pairing = startPairing(saved.lines, articles);
    refuseWholeRedo(pairing);
    return { ok: true, carried: carriedFrom(pairing, saved, saved.formalization) };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.message };
    throw error;
  }
};
