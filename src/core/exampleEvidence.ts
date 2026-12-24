import { opposite, type ExampleFormula, type ExampleResult } from "./examples.js";
import { predicatesIn } from "./lean.js";
import type { Formalization, Literal } from "./schema.js";
import type { Assignment } from "./search.js";
import { completeAssignment } from "./solve.js";

// An example as checkExample judged it, with the line it was written on.
export type CheckedExample = { line: number; formula: ExampleFormula; result: ExampleResult };

export type Claim = { line: number; name: string; description: string; literals: Literal[] };

// What a verdict asks Lean to prove: that the rules rule a situation out, or that one entity meets
// every rule and the situation.
export type Obligation =
  { kind: "ruledOut"; claim: Claim } | { kind: "happens"; claim: Claim; entity: Assignment };

// Each value is read once here and only the copy is checked and used, so input that changes between
// reads cannot be checked as one thing and proved as another.
const copyLiteral = (literal: Literal): Literal => ({
  predicate: literal.predicate,
  negated: literal.negated,
});

const copyFormula = (formula: ExampleFormula): ExampleFormula => ({
  premise: formula.premise.map(copyLiteral),
  expected: formula.expected.map(copyLiteral),
});

const refuse = (line: number, problem: string): never => {
  throw new Error(`${line}行目の例: ${problem}`);
};

// Evidence counts only as given: every predicate the rules or the claim use must have its own true
// or false, so completing the rest cannot repair an entity that did not meet them.
const copyEntity = (formalization: Formalization, claim: Claim, entity: Assignment): Assignment => {
  const used = predicatesIn(formalization.rules, {
    id: "claim",
    description: "",
    literals: claim.literals,
  });
  const values = used.map((predicate) => ({
    predicate,
    value: Object.hasOwn(entity, predicate) ? entity[predicate] : undefined,
  }));
  const missing = values.filter(({ value }) => typeof value !== "boolean");
  if (missing.length > 0)
    refuse(
      claim.line,
      `判定の対象に ${missing.map(({ predicate }) => predicate).join("・")} の値がありません`,
    );
  const given = Object.fromEntries(
    values.map(({ predicate, value }) => [predicate, value === true]),
  );
  return completeAssignment(given, formalization);
};

const sameLiteral = (left: Literal, right: Literal): boolean =>
  left.predicate === right.predicate && left.negated === right.negated;

type CopiedFailure = { expected: Literal; counterexample: Assignment };

// The only failed verdict taken: a list with no gaps, not empty, each entry naming one of the
// example's own results. Anything else would let a model prove something other than the example.
const copyFailures = (
  line: number,
  formula: ExampleFormula,
  failures: ExampleResult & { kind: "failed" },
): CopiedFailure[] => {
  const listed = failures.failures;
  const copied = Array.from({ length: listed.length }, (__, index) => {
    if (!Object.hasOwn(listed, index)) return refuse(line, "不合格の判定の一覧に抜けがあります");
    const failure = listed[index];
    return { expected: copyLiteral(failure.expected), counterexample: failure.counterexample };
  });
  const belongs = copied.every(({ expected }) =>
    formula.expected.some((own) => sameLiteral(own, expected)),
  );
  if (copied.length === 0 || !belongs) refuse(line, "不合格の判定が、例の結果と合っていません");
  return copied;
};

const withOpposite = (formula: ExampleFormula, expected: Literal): Literal[] => [
  ...formula.premise,
  opposite(expected),
];

const happens = (formalization: Formalization, claim: Claim, entity: Assignment): Obligation => ({
  kind: "happens",
  claim,
  entity: copyEntity(formalization, claim, entity),
});

const failedObligations = (
  formalization: Formalization,
  line: number,
  formula: ExampleFormula,
  result: ExampleResult & { kind: "failed" },
): Obligation[] =>
  copyFailures(line, formula, result).map(({ expected, counterexample }, index) =>
    happens(
      formalization,
      {
        line,
        name: `example_line${line}_counter_${index + 1}`,
        description: `${line}行目の例: 結果にならない対象がある`,
        literals: withOpposite(formula, expected),
      },
      counterexample,
    ),
  );

const passedObligations = (
  formalization: Formalization,
  line: number,
  formula: ExampleFormula,
  witness: Assignment,
): Obligation[] => [
  happens(
    formalization,
    {
      line,
      name: `example_line${line}_happens`,
      description: `${line}行目の例: この場面は起こり得る`,
      literals: formula.premise,
    },
    witness,
  ),
  ...formula.expected.map((expected, index): Obligation => ({
    kind: "ruledOut",
    claim: {
      line,
      name: `example_line${line}_result_${index + 1}`,
      description: `${line}行目の例: この場面では必ずこの結果になる`,
      literals: withOpposite(formula, expected),
    },
  })),
];

// Every claim a verdict makes, from a copy of the verdict that has been checked for its shape.
export const exampleObligations = (
  formalization: Formalization,
  checked: CheckedExample,
): Obligation[] => {
  const line = checked.line;
  const formula = copyFormula(checked.formula);
  const result = checked.result;
  if (result.kind === "impossible")
    return [
      {
        kind: "ruledOut",
        claim: {
          line,
          name: `example_line${line}_impossible`,
          description: `${line}行目の例: この場面は規則のもとで起こらない`,
          literals: formula.premise,
        },
      },
    ];
  if (result.kind === "failed") return failedObligations(formalization, line, formula, result);
  return passedObligations(formalization, line, formula, result.witness);
};
