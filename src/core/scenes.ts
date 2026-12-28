import type { QuantityComparison } from "./quantityIntervals.js";
import type { Assumption, Literal, Rule } from "./schema.js";
import { SearchLimit } from "./search.js";
import { findWitness, minimizeConflict, type Analysis } from "./solve.js";

export type SceneResult =
  { kind: "holds" } | { kind: "fails"; ruleIds: string[] } | { kind: "tooLarge" };

// Predicates are numbered once per run, so a key's length does not grow with a predicate's name.
// One numbering must cover every literal put in a scene while its keys are in use: names it does
// not know share one number, so their scenes would share a key.
export type Numbering = Map<string, number>;

export const numberingOf = (rules: Rule[], literals: Literal[]): Numbering => {
  const names = [
    ...rules.flatMap((rule) => [...rule.when, ...rule.then.literals]),
    ...literals,
  ].map((literal) => literal.predicate);
  return new Map([...new Set(names)].map((name, index) => [name, index]));
};

// Signed and offset past zero, so a literal and its negation are each other's opposite.
const keyOf = (numbering: Numbering, literal: Literal): number => {
  const position = (numbering.get(literal.predicate) ?? -1) + 2;
  return literal.negated ? -position : position;
};

export const distinct = (numbering: Numbering, literals: Literal[]): Literal[] => [
  ...new Map(literals.map((literal) => [keyOf(numbering, literal), literal])).values(),
];

export const sceneKey = (numbering: Numbering, literals: Literal[]): string =>
  literals
    .map((literal) => keyOf(numbering, literal))
    .sort((left, right) => left - right)
    .join(",");

// Null when a predicate is both asserted and denied: no entity is in that scene, whatever the rules.
export const together = (numbering: Numbering, literals: Literal[]): Literal[] | null => {
  const once = distinct(numbering, literals);
  const keys = new Set(once.map((literal) => keyOf(numbering, literal)));
  const contradictory = once.some((literal) => keys.has(-keyOf(numbering, literal)));
  return contradictory ? null : once;
};

const searchScene = (cache: SceneCache, assumption: Assumption): SceneResult => {
  const { rules, comparisons } = cache;
  try {
    if (findWitness(rules, assumption, comparisons) !== null) return { kind: "holds" };
    return {
      kind: "fails",
      ruleIds: minimizeConflict(rules, assumption, comparisons).map((rule) => rule.id),
    };
  } catch (error) {
    // A search past the solver's own limits must not end the run of an optional check.
    if (error instanceof SearchLimit) return { kind: "tooLarge" };
    throw error;
  }
};

// Each distinct scene is searched once; past the limit, scenes are only counted.
export type SceneCache = {
  rules: Rule[];
  // Scenes that mention compared quantities are searched with the interval rule.
  comparisons: QuantityComparison[];
  limit: number;
  results: Map<string, SceneResult>;
  unsearched: Set<string>;
};

export const sceneCache = (
  rules: Rule[],
  limit: number,
  comparisons: QuantityComparison[] = [],
): SceneCache => ({
  rules,
  comparisons,
  limit,
  results: new Map(),
  unsearched: new Set(),
});

export const sceneResult = (
  cache: SceneCache,
  key: string,
  assumption: Assumption,
): SceneResult | null => {
  const known = cache.results.get(key);
  if (known !== undefined) return known;
  if (cache.results.size >= cache.limit) {
    cache.unsearched.add(key);
    return null;
  }
  const result = searchScene(cache, assumption);
  cache.results.set(key, result);
  return result;
};

// The key is made here from the same literals the search is given, so the two cannot disagree.
// The literals must already be distinct (as `together` returns them).
export const searchLiterals = (
  cache: SceneCache,
  numbering: Numbering,
  base: Assumption,
  literals: Literal[],
): SceneResult | null => sceneResult(cache, sceneKey(numbering, literals), { ...base, literals });

export const tooLargeCount = (cache: SceneCache): number =>
  [...cache.results.values()].filter((result) => result.kind === "tooLarge").length;

// Scenes the analysis already found in conflict are left out: their clash is already reported.
export const quietAssumptions = (analysis: Analysis): Assumption[] =>
  analysis.assumptions.filter(
    (assumption) => !analysis.conflicts.some((conflict) => conflict.assumption === assumption),
  );

export const sameRules = (left: string[], right: string[]): boolean =>
  left.length === right.length && left.every((id) => right.includes(id));
