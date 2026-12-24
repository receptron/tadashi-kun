import { opposite, type ExampleFormula, type ExampleResult } from "./examples.js";
import {
  caseSplitLimitReason,
  modelProof,
  predicatesIn,
  printAxioms,
  refutationTheorem,
  type LeanTheorem,
} from "./lean.js";
import { commentText } from "./leanComment.js";
import type { Assumption, Formalization, Literal } from "./schema.js";
import type { Assignment } from "./search.js";
import { completeAssignment, minimizeConflict } from "./solve.js";

// An example as checkExample judged it, with the line it was written on.
export type CheckedExample = { line: number; formula: ExampleFormula; result: ExampleResult };

export type ExampleLeanSkip = { line: number; reason: string };

export type ExampleLeanDocument = {
  source: string;
  theorems: LeanTheorem[];
  skipped: ExampleLeanSkip[];
};

type Piece = { lines: string[]; theorems: LeanTheorem[]; skipped: ExampleLeanSkip[] };

const empty: Piece = { lines: [], theorems: [], skipped: [] };

const joinPieces = (pieces: Piece[]): Piece => ({
  lines: pieces.flatMap((piece) => piece.lines),
  theorems: pieces.flatMap((piece) => piece.theorems),
  skipped: pieces.flatMap((piece) => piece.skipped),
});

type Claim = { line: number; name: string; description: string; literals: Literal[] };

// The rules and the situation cannot hold for one entity; only the rules that matter are assumed.
const ruledOut = (formalization: Formalization, claim: Claim): Piece => {
  const assumption: Assumption = {
    id: "situation'",
    description: claim.description,
    literals: claim.literals,
  };
  const rules = minimizeConflict(formalization.rules, assumption);
  const reason = caseSplitLimitReason(predicatesIn(rules, assumption).length);
  if (reason !== null) return { ...empty, skipped: [{ line: claim.line, reason }] };
  return {
    lines: refutationTheorem(claim.name, rules, assumption),
    theorems: [{ name: claim.name, kind: "refutation" }],
    skipped: [],
  };
};

// Evidence counts only as given: every predicate the rules or the claim use must have its own true
// or false, so completing the rest cannot repair an entity that did not meet them.
const assertAssigns = (formalization: Formalization, claim: Claim, entity: Assignment): void => {
  const used = predicatesIn(formalization.rules, {
    id: "claim",
    description: "",
    literals: claim.literals,
  });
  const missing = used.filter(
    (predicate) => !Object.hasOwn(entity, predicate) || typeof entity[predicate] !== "boolean",
  );
  if (missing.length > 0)
    throw new Error(`${claim.line}行目の例: 判定の対象に ${missing.join("・")} の値がありません`);
};

// One entity, as the search found it, meets every rule and the situation.
const happens = (formalization: Formalization, claim: Claim, entity: Assignment): Piece => {
  assertAssigns(formalization, claim, entity);
  return happensProof(formalization, claim, entity);
};

const happensProof = (formalization: Formalization, claim: Claim, entity: Assignment): Piece => ({
  lines: [
    `-- ${commentText(claim.description)}`,
    `namespace ${claim.name}`,
    ...modelProof(
      formalization,
      [completeAssignment(entity, formalization)],
      [claim.literals],
      "holds",
    ),
    `end ${claim.name}`,
    "",
  ],
  theorems: [{ name: `${claim.name}.holds`, kind: "model" }],
  skipped: [],
});

const withResult = (formula: ExampleFormula, expected: Literal): Literal[] => [
  ...formula.premise,
  opposite(expected),
];

const sameLiteral = (left: Literal, right: Literal): boolean =>
  left.predicate === right.predicate && left.negated === right.negated;

// The only failed verdict taken: a list with no gaps, not empty, each entry naming one of the
// example's own results. Anything else would let a model prove something other than the example.
const assertFailuresBelong = ({ line, formula, result }: CheckedExample): void => {
  if (result.kind !== "failed") return;
  const { failures } = result;
  const belongs = Array.from({ length: failures.length }, (__, index) => index).every(
    (index) =>
      Object.hasOwn(failures, index) &&
      formula.expected.some((expected) => sameLiteral(expected, failures[index].expected)),
  );
  if (failures.length === 0 || !belongs)
    throw new Error(`${line}行目の例: 不合格の判定が、例の結果と合っていません`);
};

const examplePiece = (formalization: Formalization, checked: CheckedExample): Piece => {
  assertFailuresBelong(checked);
  const { line, formula, result } = checked;
  const prefix = `example_line${line}`;
  if (result.kind === "impossible")
    return ruledOut(formalization, {
      line,
      name: `${prefix}_impossible`,
      description: `${line}行目の例: この場面は規則のもとで起こらない`,
      literals: formula.premise,
    });
  if (result.kind === "failed")
    return joinPieces(
      result.failures.map((failure, index) =>
        happens(
          formalization,
          {
            line,
            name: `${prefix}_counter_${index + 1}`,
            description: `${line}行目の例: 結果にならない対象がある`,
            literals: withResult(formula, failure.expected),
          },
          failure.counterexample,
        ),
      ),
    );
  return joinPieces([
    happens(
      formalization,
      {
        line,
        name: `${prefix}_happens`,
        description: `${line}行目の例: この場面は起こり得る`,
        literals: formula.premise,
      },
      result.witness,
    ),
    ...formula.expected.map((expected, index) =>
      ruledOut(formalization, {
        line,
        name: `${prefix}_result_${index + 1}`,
        description: `${line}行目の例: この場面では必ずこの結果になる`,
        literals: withResult(formula, expected),
      }),
    ),
  ]);
};

// A Lean file with a theorem for each claim a verdict makes; a claim too wide to case-split on is
// listed in skipped instead, and the caller must not count it as checked.
export const generateExampleLean = (
  formalization: Formalization,
  examples: CheckedExample[],
): ExampleLeanDocument => {
  const body = joinPieces(examples.map((checked) => examplePiece(formalization, checked)));
  const header = [
    `-- tadashi-kun が例を確かめるために作ったファイル（対象: ${commentText(formalization.entity)}）`,
    "",
  ];
  return {
    source: [...header, ...body.lines, ...printAxioms(body.theorems), ""].join("\n"),
    theorems: body.theorems,
    skipped: body.skipped,
  };
};
