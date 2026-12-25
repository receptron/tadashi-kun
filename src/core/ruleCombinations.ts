import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import { findWitness, minimizeConflict, type Analysis } from "./solve.js";

// A scene costs one search, and one more per rule when it clashes; a pair only costs a lookup once
// its scene is known. Past these, scenes and pairs are counted, not searched, so a check finishes.
export const COMBINATION_LIMITS = { scenes: 400, pairs: 200_000 };
export type CombinationLimits = typeof COMBINATION_LIMITS;

export type CombinedClash = { assumption: Assumption; pair: [string, string]; ruleIds: string[] };
export type Combinations = {
  clashes: CombinedClash[];
  // Distinct scenes left unsearched at the scene limit, searches that exceeded the solver's own
  // limits, and pairs never looked at past the pair limit.
  unsearched: number;
  tooLarge: number;
  unexamined: number;
};

type SceneResult = { kind: "holds" } | { kind: "fails"; ruleIds: string[] } | { kind: "tooLarge" };

const keyOf = (literal: Literal): string => `${literal.negated ? "¬" : ""}${literal.predicate}`;

const distinct = (literals: Literal[]): Literal[] => [
  ...new Map(literals.map((literal) => [keyOf(literal), literal])).values(),
];

const sceneKey = (literals: Literal[]): string => literals.map(keyOf).sort().join("&");

// Null when a predicate is both asserted and denied: that scene fails with no rule at all, so it
// could never name both rules, and skipping it only saves the search.
const together = (literals: Literal[]): Literal[] | null => {
  const once = distinct(literals);
  const keys = new Set(once.map(keyOf));
  const contradictory = once.some((literal) =>
    keys.has(keyOf({ predicate: literal.predicate, negated: !literal.negated })),
  );
  return contradictory ? null : once;
};

const searchScene = (rules: Rule[], assumption: Assumption): SceneResult => {
  try {
    if (findWitness(rules, assumption) !== null) return { kind: "holds" };
    return { kind: "fails", ruleIds: minimizeConflict(rules, assumption).map((rule) => rule.id) };
  } catch {
    // The solver stops a search past its own limits; an optional check must not end the run.
    return { kind: "tooLarge" };
  }
};

type Search = {
  rules: Rule[];
  limits: CombinationLimits;
  named: Set<string>;
  results: Map<string, SceneResult>;
  unsearched: Set<string>;
  clashes: CombinedClash[];
  examined: number;
  unexamined: number;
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
  const literals = together([...base.literals, ...first.when, ...second.when]);
  if (literals === null) return;
  const key = sceneKey(literals);
  if (search.named.has(key)) return;
  const result = sceneResult(search, key, { ...base, literals });
  if (result?.kind !== "fails") return;
  // Without both rules the scene is one rule forbidding the other's condition, not a clash.
  if (![first.id, second.id].every((id) => result.ruleIds.includes(id))) return;
  if (search.clashes.some((clash) => sameRules(clash.ruleIds, result.ruleIds))) return;
  const pair: [string, string] = [first.id, second.id];
  search.clashes.push({ assumption: { ...base, literals }, pair, ruleIds: result.ruleIds });
};

const examineFrom = (
  search: Search,
  base: Assumption,
  conditional: Rule[],
  index: number,
): void => {
  const first = conditional[index];
  if (first === undefined) return;
  conditional.slice(index + 1).forEach((second) => {
    if (search.examined >= search.limits.pairs) search.unexamined += 1;
    else examine(search, base, first, second);
  });
};

// Scenes the analysis already found in conflict are left out: their clash is already reported.
const quietAssumptions = (analysis: Analysis): Assumption[] =>
  analysis.assumptions.filter(
    (assumption) => !analysis.conflicts.some((conflict) => conflict.assumption === assumption),
  );

// Two conditional rules may clash only where both conditions hold, a scene no assumption named.
export const combinedClashes = (
  formalization: Formalization,
  analysis: Analysis,
  limits: CombinationLimits = COMBINATION_LIMITS,
): Combinations => {
  const conditional = formalization.rules.filter((rule) => rule.when.length > 0);
  const search: Search = {
    rules: formalization.rules,
    limits,
    named: new Set(
      analysis.assumptions.map((assumption) => sceneKey(distinct(assumption.literals))),
    ),
    results: new Map(),
    unsearched: new Set(),
    clashes: [],
    examined: 0,
    unexamined: 0,
  };
  quietAssumptions(analysis).forEach((base) =>
    conditional.forEach((_, index) => examineFrom(search, base, conditional, index)),
  );
  const tooLarge = [...search.results.values()].filter((result) => result.kind === "tooLarge");
  return {
    clashes: search.clashes,
    unsearched: search.unsearched.size,
    tooLarge: tooLarge.length,
    unexamined: search.unexamined,
  };
};
