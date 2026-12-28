import { describeLiteral } from "./explain.js";
import type { QuantityComparison } from "./quantityIntervals.js";
import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import type { Assignment } from "./search.js";
import { findWitness } from "./solve.js";

// One example a person wrote: 「日帰りの出張で、申請していない → 旅費は出ない」.
export type ExampleSource = { line: number; premise: string; expected: string[] };
export type ExampleFormula = { premise: Literal[]; expected: Literal[] };
export type ParsedExamples = { examples: ExampleSource[]; problems: string[] };

export type ExpectedFailure = { expected: Literal; counterexample: Assignment };
export type ExampleResult =
  | { kind: "passed"; witness: Assignment }
  | { kind: "impossible" }
  | { kind: "failed"; witness: Assignment; failures: ExpectedFailure[] };

const ARROW = "→";
const RESULT_SEPARATOR = "、";
const COMMENT = "#";

type LineRead = { example: ExampleSource } | { problem: string } | null;

const readLine = (raw: string, index: number): LineRead => {
  const line = index + 1;
  const text = raw.trim();
  if (text === "" || text.startsWith(COMMENT)) return null;
  const sides = text.split(ARROW);
  if (sides.length !== 2)
    return { problem: `${line}行目: 「${ARROW}」をちょうど一つ書いてください` };
  const premise = sides[0].trim();
  const expected = sides[1].split(RESULT_SEPARATOR).map((part) => part.trim());
  if (premise === "") return { problem: `${line}行目: 「${ARROW}」の前に場面を書いてください` };
  if (expected.some((part) => part === ""))
    return {
      problem: `${line}行目: 「${ARROW}」の後に結果を「、」で区切って書いてください（空の結果があります）`,
    };
  return { example: { line, premise, expected } };
};

export const parseExamples = (text: string): ParsedExamples => {
  const reads = text.split(/\r?\n/).map(readLine);
  return {
    examples: reads.flatMap((read) => (read !== null && "example" in read ? [read.example] : [])),
    problems: reads.flatMap((read) => (read !== null && "problem" in read ? [read.problem] : [])),
  };
};

const assumptionOf = (literals: Literal[]): Assumption => ({
  id: "example",
  description: "利用者の例",
  literals,
});

// Spelled out rather than spread: a literal read through getters has nothing for a spread to copy.
export const opposite = (literal: Literal): Literal => ({
  predicate: literal.predicate,
  negated: !literal.negated,
});

// Passes only when the situation can happen under the rules and every result is unavoidable in it.
export const checkExample = (
  rules: Rule[],
  example: ExampleFormula,
  comparisons: QuantityComparison[] = [],
): ExampleResult => {
  const witness = findWitness(rules, assumptionOf(example.premise), comparisons);
  if (witness === null) return { kind: "impossible" };
  const failures = example.expected.flatMap((expected) => {
    const counterexample = findWitness(
      rules,
      assumptionOf([...example.premise, opposite(expected)]),
      comparisons,
    );
    return counterexample === null ? [] : [{ expected, counterexample }];
  });
  return failures.length === 0
    ? { kind: "passed", witness }
    : { kind: "failed", witness, failures };
};

// Only predicates the search assigned: one it never looked at is neither true nor false here.
const describeAssigned = (formalization: Formalization, assignment: Assignment): string[] =>
  Object.keys(assignment)
    .sort()
    .map((predicate) =>
      describeLiteral(formalization, { predicate, negated: !assignment[predicate] }),
    );

const exampleHeading = (source: ExampleSource): string =>
  `${source.line}行目: ${source.premise} ${ARROW} ${source.expected.join(RESULT_SEPARATOR)}`;

const describeFailure = (formalization: Formalization, failure: ExpectedFailure): string[] => [
  `  ${describeLiteral(formalization, failure.expected)}とは限りません。規則をすべて満たす反例:`,
  ...describeAssigned(formalization, failure.counterexample).map((line) => `    ${line}`),
];

export const describeExampleResult = (
  formalization: Formalization,
  source: ExampleSource,
  result: ExampleResult,
): string[] => {
  if (result.kind === "passed") return [`合格 ${exampleHeading(source)}`];
  if (result.kind === "impossible")
    return [
      `不合格 ${exampleHeading(source)}`,
      "  この場面は、今の規則のもとでは起こりません。このため、期待した結果は確かめられません。",
    ];
  return [
    `不合格 ${exampleHeading(source)}`,
    ...result.failures.flatMap((failure) => describeFailure(formalization, failure)),
  ];
};
