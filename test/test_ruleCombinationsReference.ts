import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { combinedClashes, type CombinedClash } from "../src/core/ruleCombinations.js";
import type { Assumption, Formalization, Literal, Rule } from "../src/core/schema.js";
import { analyze, findWitness, minimizeConflict, type Analysis } from "../src/core/solve.js";
import { createRandom, formalizationOf, lit, rule, seedFromEnv } from "./helpers.js";

const RUNS = 400;
const CONDITIONS = ["A", "B", "C"];
const OUTCOMES = ["D", "E"];
const PREDICATES = [...CONDITIONS, ...OUTCOMES];

const pick = <T>(random: () => number, items: T[]): T => items[Math.floor(random() * items.length)];
const count = (random: () => number, max: number): number => Math.floor(random() * (max + 1));

// Conditions and conclusions on separate predicates make pairs of rules that clash common.
const randomRule = (random: () => number, index: number): Rule =>
  rule(
    `rule${index + 1}`,
    Array.from({ length: random() < 0.15 ? 0 : 1 + count(random, 1) }, () =>
      lit(pick(random, CONDITIONS), random() < 0.3),
    ),
    random() < 0.8 ? "all" : "any",
    Array.from({ length: 1 + count(random, 1) }, () => lit(pick(random, OUTCOMES), random() < 0.5)),
  );

// Half the assumptions repeat the conditions of two rules, so some name a pair's scene exactly.
const randomAssumption = (random: () => number, rules: Rule[]): Literal[] => {
  if (random() < 0.5)
    return Array.from({ length: count(random, 2) }, () =>
      lit(pick(random, PREDICATES), random() < 0.5),
    );
  const both = [...pick(random, rules).when, ...pick(random, rules).when];
  return random() < 0.5 ? [...both, ...both.slice(0, 1)] : both;
};

const randomCase = (random: () => number): Formalization => {
  const rules = Array.from({ length: 1 + count(random, 5) }, (__, index) =>
    randomRule(random, index),
  );
  const assumptions = Array.from({ length: count(random, 3) }, () =>
    randomAssumption(random, rules),
  );
  return formalizationOf(PREDICATES, rules, assumptions);
};

// The definition written out with no cache and no limits, to compare the real search against.
const literalKey = (literal: Literal): string =>
  `${literal.negated ? "-" : "+"}${literal.predicate}`;
const sceneOf = (literals: Literal[]): string[] => [...new Set(literals.map(literalKey))].sort();
const sameScene = (left: string[], right: string[]): boolean => left.join() === right.join();

const reference = (formalization: Formalization, analysis: Analysis): CombinedClash[] => {
  const conditional = formalization.rules.filter((each) => each.when.length > 0);
  const named = analysis.assumptions.map((assumption) => sceneOf(assumption.literals));
  const quiet = analysis.assumptions.filter(
    (assumption) => !analysis.conflicts.some((conflict) => conflict.assumption === assumption),
  );
  return quiet.reduce<CombinedClash[]>(
    (found, base) =>
      conditional.reduce(
        (soFar, first, index) =>
          conditional.slice(index + 1).reduce((acc, second) => {
            const all = [...base.literals, ...first.when, ...second.when];
            const scene = sceneOf(all);
            const opposed = scene.some((key) =>
              scene.includes(`${key.startsWith("-") ? "+" : "-"}${key.slice(1)}`),
            );
            if (opposed || named.some((each) => sameScene(each, scene))) return acc;
            const literals = [
              ...new Map(all.map((literal) => [literalKey(literal), literal])).values(),
            ];
            const assumption: Assumption = { ...base, literals };
            if (findWitness(formalization.rules, assumption) !== null) return acc;
            const ruleIds = minimizeConflict(formalization.rules, assumption).map(
              (each) => each.id,
            );
            if (!ruleIds.includes(first.id) || !ruleIds.includes(second.id)) return acc;
            if (
              acc.some(
                (clash) =>
                  sceneOf(clash.ruleIds.map((id) => lit(id))).join() ===
                  sceneOf(ruleIds.map((id) => lit(id))).join(),
              )
            )
              return acc;
            return [...acc, { assumption, pair: [first.id, second.id], ruleIds }];
          }, soFar),
        found,
      ),
    [],
  );
};

const shape = (clashes: CombinedClash[]) =>
  clashes.map((clash) => ({
    pair: clash.pair,
    ruleIds: clash.ruleIds,
    scene: sceneOf(clash.assumption.literals),
  }));

describe("combinedClashes against the definition written out", () => {
  it("finds the same clashes in the same order when no limit is reached", () => {
    const seed = seedFromEnv();
    console.log(`seed: ${seed}`);
    const random = createRandom(seed);
    const cases = Array.from({ length: RUNS }, () => randomCase(random));
    cases.forEach((formalization, index) => {
      const analysis = analyze(formalization);
      const result = combinedClashes(formalization, analysis);
      assert.deepEqual([result.unsearched, result.tooLarge, result.unexamined], [0, 0, 0]);
      assert.deepEqual(
        shape(result.clashes),
        shape(reference(formalization, analysis)),
        `case ${index}, seed ${seed}`,
      );
    });
    assert.ok(
      cases.some(
        (formalization) =>
          combinedClashes(formalization, analyze(formalization)).clashes.length > 1,
      ),
    );
  });
});
