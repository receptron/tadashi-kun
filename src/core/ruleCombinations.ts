import {
  distinct,
  numberingOf,
  quietAssumptions,
  sameRules,
  sceneCache,
  sceneKey,
  sceneResult,
  together,
  tooLargeCount,
  type Numbering,
  type SceneCache,
} from "./scenes.js";
import { comparisonsOf } from "./quantities.js";
import type { Assumption, Formalization, Rule } from "./schema.js";
import type { Analysis } from "./solve.js";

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

type Search = {
  numbering: Numbering;
  pairLimit: number;
  named: Set<string>;
  scenes: SceneCache;
  clashes: CombinedClash[];
  examined: number;
};

const examine = (search: Search, base: Assumption, first: Rule, second: Rule): void => {
  search.examined += 1;
  // A contradictory scene fails with no rule at all, so it could never name both rules, and
  // searching it would spend the scene limit on nothing.
  const literals = together(search.numbering, [...base.literals, ...first.when, ...second.when]);
  if (literals === null) return;
  const key = sceneKey(search.numbering, literals);
  if (search.named.has(key)) return;
  const result = sceneResult(search.scenes, key, { ...base, literals });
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
  const room = Math.max(0, search.pairLimit - search.examined);
  if (first === undefined || room === 0) return;
  conditional
    .slice(index + 1, index + 1 + room)
    .forEach((second) => examine(search, base, first, second));
};

// Fewer than two rules make no pair; the formula alone would give -0 for none.
const pairCount = (count: number): number => (count < 2 ? 0 : (count * (count - 1)) / 2);

const searchFor = (
  formalization: Formalization,
  analysis: Analysis,
  limits: CombinationLimits,
): Search => {
  const numbering = numberingOf(
    formalization.rules,
    analysis.assumptions.flatMap((assumption) => assumption.literals),
  );
  return {
    numbering,
    pairLimit: limits.pairs,
    named: new Set(
      analysis.assumptions.map((assumption) =>
        sceneKey(numbering, distinct(numbering, assumption.literals)),
      ),
    ),
    scenes: sceneCache(formalization.rules, limits.scenes, comparisonsOf(formalization)),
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
  return {
    clashes: search.clashes,
    unsearched: search.scenes.unsearched.size,
    tooLarge: tooLargeCount(search.scenes),
    unexamined: bases.length * pairCount(conditional.length) - search.examined,
  };
};
