import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formalizationSchema,
  type Formalization,
  type Literal,
  type Rule,
} from "../src/core/schema.js";
import { stateSchema, type State } from "../src/core/state.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export const examplePath = (name: string): string => path.join(here, "..", "examples", name);

export const loadExampleState = (name: string): State =>
  stateSchema.parse(JSON.parse(readFileSync(examplePath(name), "utf8")));

export const loadExample = (name: string): Formalization => {
  const formalization = loadExampleState(name).formalization;
  if (formalization === null) throw new Error(`${name} に論理式がありません`);
  return formalization;
};

export const loadFixture = (name: string): Formalization =>
  formalizationSchema.parse(JSON.parse(readFileSync(path.join(here, "fixtures", name), "utf8")));

export const lit = (predicate: string, negated = false): Literal => ({ predicate, negated });

export const rule = (id: string, when: Literal[], kind: "all" | "any", then: Literal[]): Rule => ({
  id,
  article: id,
  source: id,
  when,
  then: { kind, literals: then },
});

export const formalizationOf = (
  predicateIds: string[],
  rules: Rule[],
  assumptions: Literal[][] = [],
): Formalization => ({
  entity: "対象",
  predicates: predicateIds.map((id) => ({ id, label: id })),
  rules,
  assumptions: assumptions.map((literals, index) => ({
    id: `assume${index + 1}`,
    description: `前提${index + 1}`,
    literals,
  })),
  limitations: [],
});

export const createRandom = (seed: number): (() => number) => {
  const state = { value: seed >>> 0 };
  return () => {
    state.value = (state.value + 0x6d2b79f5) >>> 0;
    const mixed = Math.imul(state.value ^ (state.value >>> 15), 1 | state.value);
    const result = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((result ^ (result >>> 14)) >>> 0) / 4294967296;
  };
};

const pick = <T>(random: () => number, items: T[]): T => items[Math.floor(random() * items.length)];

const randomLiterals = (
  random: () => number,
  predicateIds: string[],
  maxCount: number,
): Literal[] =>
  Array.from({ length: Math.floor(random() * (maxCount + 1)) }, () =>
    lit(pick(random, predicateIds), random() < 0.5),
  );

export const randomFormalization = (random: () => number): Formalization => {
  const predicateIds = ["A", "B", "C", "D", "E"].slice(0, 2 + Math.floor(random() * 4));
  const rules = Array.from({ length: 1 + Math.floor(random() * 6) }, (__, index) =>
    rule(
      `rule${index + 1}`,
      randomLiterals(random, predicateIds, 2),
      random() < 0.7 ? "all" : "any",
      randomLiterals(random, predicateIds, 2),
    ),
  );
  const assumptions = Array.from({ length: Math.floor(random() * 3) }, () =>
    randomLiterals(random, predicateIds, 2),
  );
  return formalizationOf(predicateIds, rules, assumptions);
};

export const seedFromEnv = (): number => {
  const fromEnv = Number.parseInt(process.env.TADASHI_TEST_SEED ?? "", 10);
  return Number.isInteger(fromEnv) ? fromEnv : Date.now() % 1_000_000;
};
