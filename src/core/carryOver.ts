import { splitArticles, type Article } from "./articles.js";
import { isDefinition, lineDigest, lineMarks } from "./lineMarks.js";
import type { Assumption, Formalization, Rule } from "./schema.js";
import type { Answer, LineMark } from "./state.js";

export type Carried = {
  answers: Answer[];
  formalization: Formalization;
  redo: Article[];
  removed: number;
};

export type CarryOver = { ok: true; carried: Carried } | { ok: false; reason: string };

export type SavedWork = {
  lines?: LineMark[] | undefined;
  answers: Answer[];
  formalization: Formalization | null;
};

type Lines = { old: LineMark[]; current: LineMark[]; articles: readonly Article[] };

// Only a text that occurs once before and once now pairs, so two equal lines never swap their work.
type Pairing = { lines: Lines; oldToNew: Map<number, number>; redo: Set<number> };

class Refusal extends Error {}

const countOf = (marks: readonly LineMark[]): Map<string, number> =>
  marks.reduce(
    (counts, mark) => counts.set(mark.digest, (counts.get(mark.digest) ?? 0) + 1),
    new Map<string, number>(),
  );

const pairLines = (lines: Lines): Map<number, number> => {
  const oldCounts = countOf(lines.old);
  const newCounts = countOf(lines.current);
  const newIndex = new Map(lines.current.map((mark, index) => [mark.digest, index]));
  const pairs = lines.old.flatMap((mark, index): [number, number][] =>
    oldCounts.get(mark.digest) === 1 && newCounts.get(mark.digest) === 1
      ? [[index, newIndex.get(mark.digest) ?? -1]]
      : [],
  );
  return new Map(pairs);
};

const unpairedNew = (pairing: Pairing): number[] => {
  const paired = new Set(pairing.oldToNew.values());
  return pairing.lines.current.flatMap((_, index) => (paired.has(index) ? [] : [index]));
};

const unpairedOld = (pairing: Pairing): LineMark[] =>
  pairing.lines.old.filter((_, index) => !pairing.oldToNew.has(index));

const refuseWholeRedo = (pairing: Pairing): void => {
  const gone = unpairedOld(pairing);
  const added = unpairedNew(pairing);
  if (gone.length === 0 && added.length === 0)
    throw new Refusal("行の文は変わらず、並び方だけが変わったため");
  const addedDefinition = added.some((index) =>
    isDefinition(pairing.lines.articles[index]?.text ?? ""),
  );
  if (addedDefinition || gone.some((mark) => mark.defines === true))
    throw new Refusal("言葉を定める行（「〜」とは）が変わったため");
};

const oldIndexesOf = (pairing: Pairing, label: string): number[] =>
  pairing.lines.old.flatMap((mark, index) => (mark.label === label.trim() ? [index] : []));

// The same label can stand for several lines (two 第19条); all of them must now share one label.
const newLabelOf = (pairing: Pairing, label: string): string | null => {
  const labels = new Set(
    oldIndexesOf(pairing, label).map((index) => {
      const next = pairing.oldToNew.get(index);
      return next === undefined ? null : (pairing.lines.current[next]?.label ?? null);
    }),
  );
  const [only] = [...labels];
  return labels.size === 1 && only !== undefined ? only : null;
};

const sourceDigests = (source: string): Set<string> => {
  const raw = source.trim();
  const read = splitArticles(raw)[0]?.text ?? raw;
  return new Set([raw, raw.replace(/^\S+\s+/, ""), read].map(lineDigest));
};

// Every line a rule may have been made from: its label, or a line whose text is its source.
const originsOf = (pairing: Pairing, rule: Rule): number[] => {
  const digests = sourceDigests(rule.source);
  const bySource = pairing.lines.old.flatMap((mark, index) =>
    digests.has(mark.digest) ? [index] : [],
  );
  return [...new Set([...oldIndexesOf(pairing, rule.article), ...bySource])];
};

const relabeledRule = (pairing: Pairing, rule: Rule): Rule => {
  if (oldIndexesOf(pairing, rule.article).length === 0) return rule;
  const article = newLabelOf(pairing, rule.article);
  if (article === null) throw new Refusal(`規則 ${rule.id} の行の番号を付け替えられないため`);
  return { ...rule, article };
};

// A rule whose line changed is dropped, and the unchanged lines it may have come from are redone too.
const keptRule = (pairing: Pairing, rule: Rule): Rule | null => {
  const origins = originsOf(pairing, rule);
  if (origins.length === 0)
    throw new Refusal(`規則 ${rule.id} がどの行から作られたか分からないため`);
  if (origins.every((index) => pairing.oldToNew.has(index))) return relabeledRule(pairing, rule);
  origins.forEach((index) => {
    const next = pairing.oldToNew.get(index);
    if (next !== undefined) pairing.redo.add(next);
  });
  return null;
};

const keptLabel = (pairing: Pairing, label: string): string | null => {
  const olds = oldIndexesOf(pairing, label);
  const untouched = olds.every((index) => {
    const next = pairing.oldToNew.get(index);
    return next !== undefined && !pairing.redo.has(next);
  });
  return olds.length > 0 && untouched ? newLabelOf(pairing, label) : null;
};

const keptAnswer = (pairing: Pairing, answer: Answer): Answer | null => {
  const articles = answer.articles.map((label) => keptLabel(pairing, label));
  return articles.every((label): label is string => label !== null)
    ? { ...answer, articles }
    : null;
};

const LIMITATION_LABEL = /^([^:：\s]+)\s*[:：]/;

const keptLimitation = (pairing: Pairing, limitation: string): string | null => {
  const label = LIMITATION_LABEL.exec(limitation)?.[1];
  if (label === undefined || oldIndexesOf(pairing, label).length === 0) return limitation;
  const next = keptLabel(pairing, label);
  return next === null ? null : limitation.replace(label, next);
};

const predicatesOf = (rules: readonly Rule[]): Set<string> =>
  new Set(rules.flatMap((rule) => [...rule.when, ...rule.then.literals].map((l) => l.predicate)));

const keptFormalization = (pairing: Pairing, saved: Formalization): Formalization => {
  const rules = saved.rules.flatMap((rule) => keptRule(pairing, rule) ?? []);
  const used = predicatesOf(rules);
  const assumptions = saved.assumptions.filter((assumption: Assumption) =>
    assumption.literals.every((literal) => used.has(literal.predicate)),
  );
  return {
    entity: saved.entity,
    predicates: saved.predicates.filter((predicate) => used.has(predicate.id)),
    rules,
    assumptions,
    limitations: saved.limitations.flatMap((line) => keptLimitation(pairing, line) ?? []),
  };
};

const carried = (pairing: Pairing, saved: SavedWork, formalization: Formalization): Carried => {
  unpairedNew(pairing).forEach((index) => pairing.redo.add(index));
  const redo = [...pairing.redo].sort((a, b) => a - b);
  return {
    answers: saved.answers.flatMap((answer) => keptAnswer(pairing, answer) ?? []),
    formalization,
    redo: redo.flatMap((index) => pairing.lines.articles[index] ?? []),
    removed: unpairedOld(pairing).length,
  };
};

const startPairing = (old: LineMark[], articles: readonly Article[]): Pairing => {
  const lines = { old, current: lineMarks(articles), articles };
  return { lines, oldToNew: pairLines(lines), redo: new Set() };
};

// What of the saved work still holds for the current lines, and which lines must be read again;
// anything it cannot place for certain makes the whole document be read again instead.
export const carryOver = (saved: SavedWork, articles: readonly Article[]): CarryOver => {
  if (saved.lines === undefined) return { ok: false, reason: "前の版の保存ファイルのため" };
  if (saved.formalization === null) return { ok: false, reason: "論理式がまだないため" };
  try {
    const pairing = startPairing(saved.lines, articles);
    refuseWholeRedo(pairing);
    const formalization = keptFormalization(pairing, saved.formalization);
    return { ok: true, carried: carried(pairing, saved, formalization) };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.message };
    throw error;
  }
};
