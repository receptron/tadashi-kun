import type { ComparisonOperator, QuantityComparison } from "../src/core/quantityIntervals.js";
import type { Formalization, Literal } from "../src/core/schema.js";
import { formalizationOf, lit, rule } from "./helpers.js";

export const compared = (
  predicate: string,
  operator: ComparisonOperator,
  value: number,
  quantity = "Fare",
): QuantityComparison => ({ predicate, quantity, operator, value });

// Plain predicates and comparisons together, every compared quantity declared once.
export const withComparisons = (
  formalization: Formalization,
  comparisons: readonly QuantityComparison[],
): Formalization => ({
  ...formalization,
  predicates: [
    ...formalization.predicates,
    ...comparisons.map(({ predicate, quantity, operator, value }) => ({
      id: predicate,
      label: `${quantity} ${operator} ${value}`,
      comparison: { quantity, operator, value },
    })),
  ],
  quantities: [...new Set(comparisons.map((comparison) => comparison.quantity))].map((id) => ({
    id,
    label: id === "Fare" ? "交通費" : id,
    unit: id === "Fare" ? "円" : "",
  })),
});

export const comparedFormalization = (
  plain: string[],
  comparisons: QuantityComparison[],
  rules: Parameters<typeof formalizationOf>[1],
  assumptions: Literal[][] = [],
): Formalization => withComparisons(formalizationOf(plain, rules, assumptions), comparisons);

const ORACLE: Record<ComparisonOperator, (x: number, value: number) => boolean> = {
  "<": (x, value) => x < value,
  "<=": (x, value) => x <= value,
  ">": (x, value) => x > value,
  ">=": (x, value) => x >= value,
  "=": (x, value) => x === value,
  "!=": (x, value) => x !== value,
};
export const ORACLE_OPERATORS: ComparisonOperator[] = ["<", "<=", ">", ">=", "=", "!="];

export const oracleHolds = (comparison: QuantityComparison, x: number): boolean =>
  ORACLE[comparison.operator](x, comparison.value);

export const GENERATED_REACH = 3;

const pick = <T>(random: () => number, items: T[]): T => items[Math.floor(random() * items.length)];

const randomLiterals = (random: () => number, ids: string[], max: number): Literal[] =>
  Array.from({ length: Math.floor(random() * (max + 1)) }, () =>
    lit(pick(random, ids), random() < 0.5),
  );

// Rules over plain predicates and comparisons of one or two quantities with small constants.
export const randomComparedFormalization = (random: () => number): Formalization => {
  const plain = ["A", "B", "C"].slice(0, 1 + Math.floor(random() * 3));
  const quantities = random() < 0.3 ? ["Fare", "Days"] : ["Fare"];
  const comparisons = Array.from({ length: 1 + Math.floor(random() * 4) }, (__, index) =>
    compared(
      `Q${index}`,
      pick(random, ORACLE_OPERATORS),
      Math.floor(random() * (2 * GENERATED_REACH + 1)) - GENERATED_REACH,
      pick(random, quantities),
    ),
  );
  const ids = [...plain, ...comparisons.map((comparison) => comparison.predicate)];
  const rules = Array.from({ length: 1 + Math.floor(random() * 4) }, (__, index) =>
    rule(
      `rule${index + 1}`,
      randomLiterals(random, ids, 2),
      random() < 0.7 ? "all" : "any",
      randomLiterals(random, ids, 2),
    ),
  );
  const assumptions = Array.from({ length: Math.floor(random() * 3) }, () =>
    randomLiterals(random, ids, 2),
  );
  return comparedFormalization(plain, comparisons, rules, assumptions);
};
