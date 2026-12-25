import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import { findWitness, minimizeConflict, type Analysis } from "./solve.js";

// Each scene costs a search and, when it clashes, one more search per rule; past this many the
// rest are counted, not searched, so a long document still finishes.
export const MAX_COMBINED_SCENES = 400;

export type CombinedClash = { assumption: Assumption; pair: [string, string]; ruleIds: string[] };
export type Combinations = { clashes: CombinedClash[]; unsearched: number };

const keyOf = (literal: Literal): string => `${literal.negated ? "¬" : ""}${literal.predicate}`;

// The literals once each, or null when one is both asserted and denied: that scene needs no rule to
// fail, so it could never name both rules, and skipping it only saves the search.
const together = (literals: Literal[]): Literal[] | null => {
  const byKey = new Map(literals.map((literal) => [keyOf(literal), literal]));
  const contradictory = [...byKey.values()].some((literal) =>
    byKey.has(keyOf({ predicate: literal.predicate, negated: !literal.negated })),
  );
  return contradictory ? null : [...byKey.values()];
};

const sameScene = (left: Literal[], right: Literal[]): boolean =>
  left.length === right.length &&
  left.every((literal) => right.some((other) => keyOf(other) === keyOf(literal)));

type Scene = { assumption: Assumption; pair: [string, string] };

const scenesFor = (base: Assumption, conditional: Rule[], checked: Literal[][]): Scene[] =>
  conditional.flatMap((first, index) =>
    conditional.slice(index + 1).flatMap((second) => {
      const literals = together([...base.literals, ...first.when, ...second.when]);
      if (literals === null || checked.some((scene) => sameScene(scene, literals))) return [];
      const assumption: Assumption = {
        id: `${base.id}+${first.id}+${second.id}`,
        description: `${base.description}。そのうえ ${first.id} と ${second.id} の条件がそろう`,
        literals,
      };
      return [{ assumption, pair: [first.id, second.id] satisfies [string, string] }];
    }),
  );

const sameRules = (left: string[], right: string[]): boolean =>
  left.length === right.length && left.every((id) => right.includes(id));

// Scenes the analysis already found in conflict are left out: their clash is already reported.
const quietAssumptions = (analysis: Analysis): Assumption[] =>
  analysis.assumptions.filter(
    (assumption) => !analysis.conflicts.some((conflict) => conflict.assumption === assumption),
  );

// Two conditional rules may clash only where both conditions hold, a scene no assumption named.
export const combinedClashes = (
  formalization: Formalization,
  analysis: Analysis,
  limit: number = MAX_COMBINED_SCENES,
): Combinations => {
  const conditional = formalization.rules.filter((rule) => rule.when.length > 0);
  const checked = analysis.assumptions.map((assumption) => assumption.literals);
  const scenes = quietAssumptions(analysis).flatMap((base) =>
    scenesFor(base, conditional, checked),
  );
  const clashes = scenes.slice(0, limit).reduce<CombinedClash[]>((found, scene) => {
    if (findWitness(formalization.rules, scene.assumption) !== null) return found;
    const ruleIds = minimizeConflict(formalization.rules, scene.assumption).map((rule) => rule.id);
    // Without both rules the scene is merely one rule forbidding the other's condition, not a clash.
    if (!scene.pair.every((id) => ruleIds.includes(id))) return found;
    if (found.some((clash) => sameRules(clash.ruleIds, ruleIds))) return found;
    return [...found, { ...scene, ruleIds }];
  }, []);
  return { clashes, unsearched: Math.max(0, scenes.length - limit) };
};
