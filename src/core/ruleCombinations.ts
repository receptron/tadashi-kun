import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import { SearchLimit } from "./search.js";
import { findWitness, minimizeConflict, type Analysis } from "./solve.js";

// A scene costs one search, and one more per rule when it clashes; a pair only costs a lookup once
// its scene is known. Past these, scenes and pairs are counted, not searched, so a check finishes.
export const COMBINATION_LIMITS = { scenes: 400, pairs: 200_000 };
export type CombinationLimits = typeof COMBINATION_LIMITS;

export type CombinedClash = { assumption: Assumption; pair: [string, string]; ruleIds: string[] };
export type Combinations = {
  clashes: CombinedClash[];
  // Distinct scenes left unsearched at the scene limit, searches that exceeded the solver's own
  // limits, and pair visits (one per assumption and pair of rules) never made past the pair limit.
  unsearched: number;
  tooLarge: number;
  unexamined: number;
};

type SceneResult = { kind: "holds" } | { kind: "fails"; ruleIds: string[] } | { kind: "tooLarge" };

// Predicates are numbered once per run, so a key's length does not grow with a predicate's name.
type Numbering = Map<string, number>;

const numberingOf = (rules: Rule[], assumptions: Assumption[]): Numbering => {
  const names = [
    ...rules.flatMap((rule) => [...rule.when, ...rule.then.literals]),
    ...assumptions.flatMap((assumption) => assumption.literals),
  ].map((literal) => literal.predicate);
  return new Map([...new Set(names)].map((name, index) => [name, index]));
};

// Signed and offset past zero, so a literal and its negation are each other's opposite.
const keyOf = (numbering: Numbering, literal: Literal): number => {
  const position = (numbering.get(literal.predicate) ?? -1) + 2;
  return literal.negated ? -position : position;
};

const distinct = (numbering: Numbering, literals: Literal[]): Literal[] => [
  ...new Map(literals.map((literal) => [keyOf(numbering, literal), literal])).values(),
];

const sceneKey = (numbering: Numbering, literals: Literal[]): string =>
  literals
    .map((literal) => keyOf(numbering, literal))
    .sort((left, right) => left - right)
    .join(",");

// Null when a predicate is both asserted and denied: that scene fails with no rule at all, so it
// could never name both rules, and searching it would spend the scene limit on nothing.
const together = (numbering: Numbering, literals: Literal[]): Literal[] | null => {
  const once = distinct(numbering, literals);
  const keys = new Set(once.map((literal) => keyOf(numbering, literal)));
  const contradictory = once.some((literal) => keys.has(-keyOf(numbering, literal)));
  return contradictory ? null : once;
};

const searchScene = (rules: Rule[], assumption: Assumption): SceneResult => {
  try {
    if (findWitness(rules, assumption) !== null) return { kind: "holds" };
    return { kind: "fails", ruleIds: minimizeConflict(rules, assumption).map((rule) => rule.id) };
  } catch (error) {
    // A search past the solver's own limits must not end the run of an optional check.
    if (error instanceof SearchLimit) return { kind: "tooLarge" };
    throw error;
  }
};

type Search = {
  rules: Rule[];
  numbering: Numbering;
  limits: CombinationLimits;
  named: Set<string>;
  results: Map<string, SceneResult>;
  unsearched: Set<string>;
  clashes: CombinedClash[];
  examined: number;
};

const sceneResult = (search: Search, key: string, assumption: Assumption): SceneResult | null => {
  const known = search.results.get(key);
  if (known !== undefined) return known;
  if (search.results.size >= search.limits.scenes) {
    search.unsearched.add(key);
    return null;
  }
  const result = searchScene(search.rules, assumption);
  search.results.set(key, result);
  return result;
};

const sameRules = (left: string[], right: string[]): boolean =>
  left.length === right.length && left.every((id) => right.includes(id));

const examine = (search: Search, base: Assumption, first: Rule, second: Rule): void => {
  search.examined += 1;
  const literals = together(search.numbering, [...base.literals, ...first.when, ...second.when]);
  if (literals === null) return;
  const key = sceneKey(search.numbering, literals);
  if (search.named.has(key)) return;
  const result = sceneResult(search, key, { ...base, literals });
  if (result?.kind !== "fails") return;
  // The chosen set must hold both rules; otherwise the scene fails for some other reason, such as
  // one rule forbidding the other's condition.
  if (![first.id, second.id].every((id) => result.ruleIds.includes(id))) return;
  if (search.clashes.some((clash) => sameRules(clash.ruleIds, result.ruleIds))) return;
  const pair: [string, string] = [first.id, second.id];
  search.clashes.push({ assumption: { ...base, literals }, pair, ruleIds: result.ruleIds });
};

// Stops at the pair limit; the visits left over are counted from the sizes, not walked.
const examineFrom = (
  search: Search,
  base: Assumption,
  conditional: Rule[],
  index: number,
): void => {
  const first = conditional[index];
  const room = Math.max(0, search.limits.pairs - search.examined);
  if (first === undefined || room === 0) return;
  conditional
    .slice(index + 1, index + 1 + room)
    .forEach((second) => examine(search, base, first, second));
};

const pairCount = (count: number): number => (count * (count - 1)) / 2;

// Scenes the analysis already found in conflict are left out: their clash is already reported.
const quietAssumptions = (analysis: Analysis): Assumption[] =>
  analysis.assumptions.filter(
    (assumption) => !analysis.conflicts.some((conflict) => conflict.assumption === assumption),
  );

const searchFor = (
  formalization: Formalization,
  analysis: Analysis,
  limits: CombinationLimits,
): Search => {
  const numbering = numberingOf(formalization.rules, analysis.assumptions);
  return {
    rules: formalization.rules,
    numbering,
    limits,
    named: new Set(
      analysis.assumptions.map((assumption) =>
        sceneKey(numbering, distinct(numbering, assumption.literals)),
      ),
    ),
    results: new Map(),
    unsearched: new Set(),
    clashes: [],
    examined: 0,
  };
};

// Two conditional rules may clash only where both conditions hold, a scene no assumption named.
export const combinedClashes = (
  formalization: Formalization,
  analysis: Analysis,
  limits: CombinationLimits = COMBINATION_LIMITS,
): Combinations => {
  const conditional = formalization.rules.filter((rule) => rule.when.length > 0);
  const search = searchFor(formalization, analysis, limits);
  const bases = quietAssumptions(analysis);
  bases.forEach((base) =>
    conditional.forEach((_, index) => examineFrom(search, base, conditional, index)),
  );
  const tooLarge = [...search.results.values()].filter((result) => result.kind === "tooLarge");
  return {
    clashes: search.clashes,
    unsearched: search.unsearched.size,
    tooLarge: tooLarge.length,
    unexamined: bases.length * pairCount(conditional.length) - search.examined,
  };
};
