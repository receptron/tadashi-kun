import {
  articleMentions,
  articleOfLabel,
  lineMentions,
  lineOfLabel,
  unreadableReference,
  withoutExcerpts,
} from "./lineMentions.js";
import { renderedLine, splitArticles, type Article } from "./articles.js";
import { oldMovedTogether, RedoLines, sameLines, spreadOverLines } from "./carrySpread.js";
import { noCounts, settleChecks, type CarryCounts, type Check, type Reads } from "./carrySettle.js";
import { lineCounter, type LineCounter } from "./lineCounter.js";
import type { Span } from "./lineDependencies.js";
import { lineDigest, lineMarks } from "./lineMarks.js";
import { quantitiesFor } from "./quantities.js";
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
  redo: RedoLines;
  dependencies: Span[][];
  references: Span[][][];
  oldByLabel: Map<string, number[]>;
  oldByDigest: Map<string, number[]>;
  origins: Map<Rule, Origins>;
  sentences: { old: number[][]; current: number[][] };
  // What the answer or rule being checked reads, so it is checked again only when that changes.
  reading: Reads | null;
  // Whether each article run's fixed part holds, by its first old line.
  fixedSpans: Map<number, boolean>;
  // The current lines read again, counted by range; `taken` of the redo set are marked in it.
  redoCount: { counter: LineCounter; taken: number };
  counts: CarryCounts;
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
  pairing.reading?.lines.push(oldIndex);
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

// What does not depend on the lines read again: the heading keeps its number, the lines keep their
// order, and nothing joins the article.
const spanFixed = (pairing: Pairing, span: LineRun, article: string): boolean => {
  const start = pairing.oldToNew.get(span.start);
  const label = start === undefined ? undefined : pairing.lines.current[start]?.label;
  if (start === undefined || label === undefined || articleOfLabel(label) !== article) return false;
  if (!oldMovedTogether(pairing, span.start, span.end - 1, start - span.start)) return false;
  const end = start + (span.end - span.start);
  const next = pairing.lines.current[end];
  return next === undefined || (endsArticle(next) && !wrappedInto(pairing, span.end - 1, end));
};

const knownSpanFixed = (pairing: Pairing, span: LineRun, article: string): boolean => {
  const known = pairing.fixedSpans.get(span.start);
  if (known !== undefined) return known;
  pairing.counts.spanScans += 1;
  const fixed = spanFixed(pairing, span, article);
  pairing.fixedSpans.set(span.start, fixed);
  return fixed;
};

const redoIn = (pairing: Pairing, from: number, to: number): boolean => {
  const { counter, taken } = pairing.redoCount;
  const fresh = pairing.redo.since(taken);
  fresh.forEach(counter.mark);
  pairing.counts.counterMarks += fresh.length;
  pairing.redoCount.taken = pairing.redo.size;
  return counter.anyIn(from, to);
};

// Every line of the article is kept where its fixed part put it, so only the range is asked about.
const spanStays = (pairing: Pairing, span: LineRun, article: string): boolean => {
  pairing.reading?.spans.push({ from: span.start, to: span.end - 1 });
  if (!knownSpanFixed(pairing, span, article)) return false;
  const start = pairing.oldToNew.get(span.start) ?? -1;
  return !redoIn(pairing, start, start + (span.end - span.start) - 1);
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

// The lines of each sentence, a sentence running on until a line ends with 。.
const sentencesOf = (marks: readonly LineMark[]): number[][] =>
  marks.reduce<number[][]>((sentences, mark, index) => {
    const open = index > 0 && marks[index - 1]?.continues === true;
    const last = sentences[sentences.length - 1];
    if (open && last !== undefined) last.push(index);
    else sentences.push([index]);
    return sentences;
  }, []);

type Kept = { rules: Rule[]; answers: Answer[] };
type Verdicts = { rules: (Rule | null)[]; answers: (Answer | null)[] };

const recorded =
  <T>(pairing: Pairing, check: () => T | null, keep: (kept: T | null) => void) =>
  (): Reads | null => {
    const reads: Reads = { lines: [], spans: [] };
    pairing.reading = reads;
    try {
      const kept = check();
      keep(kept);
      return kept === null ? null : reads;
    } finally {
      pairing.reading = null;
    }
  };

// Holes in the saved lists are skipped, as before, and each item keeps its own index.
const checksOf = (
  pairing: Pairing,
  saved: SavedWork,
  formalization: Formalization,
  verdicts: Verdicts,
): Check[] => [
  ...formalization.rules.flatMap((rule, index) =>
    recorded(
      pairing,
      () => keptRule(pairing, rule),
      (kept) => (verdicts.rules[index] = kept),
    ),
  ),
  ...saved.answers.flatMap((answer, index) =>
    recorded(
      pairing,
      () => (answer.articles.length === 0 ? answer : keptAnswer(pairing, answer)),
      (kept) => (verdicts.answers[index] = kept),
    ),
  ),
];

// A slot lists every place its words may point to; it holds when each place is the same lines.
const sameReference = (pairing: Pairing, before: readonly Span[], now: readonly Span[]): boolean =>
  before.length === now.length &&
  before.every((span, place) => {
    const current = now[place];
    return current !== undefined && sameLines(pairing, span, current);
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

// Depends only on how lines paired, not on what is read again, so it is decided once.
const redoLinesThatLostTargets = (pairing: Pairing): void => {
  pairing.lines.old.forEach((mark, index) => {
    if (pairing.oldToNew.has(index) && lostTarget(pairing, index, mark)) redoOld(pairing, [index]);
  });
};

const settle = (pairing: Pairing, saved: SavedWork, formalization: Formalization): Kept => {
  const verdicts: Verdicts = { rules: [], answers: [] };
  settleChecks({
    checks: checksOf(pairing, saved, formalization, verdicts),
    redo: pairing.redo,
    newToOld: pairing.newToOld,
    oldCount: pairing.lines.old.length,
    spread: () => spreadOverLines(pairing, pairing.counts),
    counts: pairing.counts,
  });
  return {
    rules: verdicts.rules.flatMap((rule) => rule ?? []),
    answers: verdicts.answers.flatMap((answer) => answer ?? []),
  };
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
  const predicates = saved.predicates.filter((predicate) => used.has(predicate.id));
  return {
    entity: saved.entity,
    predicates,
    ...quantitiesFor(saved, predicates),
    rules,
    assumptions: saved.assumptions,
    limitations: saved.limitations.flatMap((line) => keptLimitation(pairing, line) ?? []),
  };
};

const startPairing = (
  old: LineMark[],
  articles: readonly Article[],
  counts: CarryCounts,
): Pairing => {
  const lines = { old, current: lineMarks(articles), articles };
  const oldToNew = pairLines(lines);
  const newToOld = new Map([...oldToNew].map(([from, to]) => [to, from]));
  const redo = new RedoLines();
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
    reading: null,
    fixedSpans: new Map<number, boolean>(),
    redoCount: { counter: lineCounter(lines.current.length), taken: 0 },
    counts,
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
export const carryOver = (
  saved: SavedWork,
  articles: readonly Article[],
  counts: CarryCounts = noCounts(),
): CarryOver => {
  if (saved.lines === undefined) return { ok: false, reason: "前の版の保存ファイルのため" };
  if (saved.formalization === null) return { ok: false, reason: "論理式がまだないため" };
  try {
    const pairing = startPairing(saved.lines, articles, counts);
    refuseWholeRedo(pairing);
    return { ok: true, carried: carriedFrom(pairing, saved, saved.formalization) };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.message };
    throw error;
  }
};
