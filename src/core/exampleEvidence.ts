import { z } from "zod";
import {
  opposite,
  type ExampleFormula,
  type ExampleResult,
  type ExpectedFailure,
} from "./examples.js";
import { predicatesIn } from "./lean.js";
import { formalizationSchema, literalSchema, type Formalization, type Literal } from "./schema.js";
import type { Assignment } from "./search.js";
import { completeAssignment } from "./solve.js";

// An example as checkExample judged it, with the line it was written on.
export type CheckedExample = { line: number; formula: ExampleFormula; result: ExampleResult };

export type Claim = { line: number; name: string; description: string; literals: Literal[] };

// What a verdict asks Lean to prove: that the rules rule a situation out, or that one entity meets
// every rule and the situation.
export type Obligation =
  { kind: "ruledOut"; claim: Claim } | { kind: "happens"; claim: Claim; entity: Assignment };

const refuse = (line: number, problem: string): never => {
  throw new Error(`${line}行目の例: ${problem}`);
};

// Evidence counts only as given: every predicate the rules or the claim use must have its own true
// or false, so completing the rest cannot repair an entity that did not meet them.
const givenEntity = (
  formalization: Formalization,
  claim: Claim,
  entity: Assignment,
): Assignment => {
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

// A model defines only the declared predicates, so an example may name no other.
const assertDeclared = (
  formalization: Formalization,
  line: number,
  formula: ExampleFormula,
): void => {
  const declared = new Set(formalization.predicates.map((predicate) => predicate.id));
  const unknown = [...formula.premise, ...formula.expected]
    .map((literal) => literal.predicate)
    .filter((predicate) => !declared.has(predicate));
  if (unknown.length > 0)
    refuse(line, `述語 ${[...new Set(unknown)].join("・")} が predicates にありません`);
};

const sameLiteral = (left: Literal, right: Literal): boolean =>
  left.predicate === right.predicate && left.negated === right.negated;

// The only failed verdict taken: not empty, each entry naming one of the example's own results.
// Anything else would let a model prove something other than the example.
const assertFailuresBelong = (
  line: number,
  formula: ExampleFormula,
  failures: ExpectedFailure[],
): void => {
  const belongs = failures.every(({ expected }) =>
    formula.expected.some((own) => sameLiteral(own, expected)),
  );
  if (failures.length === 0 || !belongs) refuse(line, "不合格の判定が、例の結果と合っていません");
};

const withOpposite = (formula: ExampleFormula, expected: Literal): Literal[] => [
  ...formula.premise,
  opposite(expected),
];

const happens = (formalization: Formalization, claim: Claim, entity: Assignment): Obligation => ({
  kind: "happens",
  claim,
  entity: givenEntity(formalization, claim, entity),
});

const failedObligations = (
  formalization: Formalization,
  line: number,
  formula: ExampleFormula,
  result: ExampleResult & { kind: "failed" },
): Obligation[] => {
  assertFailuresBelong(line, formula, result.failures);
  return result.failures.map(({ expected, counterexample }, index) =>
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
};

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

const assignmentSchema = z.record(z.string(), z.boolean());

const checkedExampleSchema: z.ZodType<CheckedExample> = z.object({
  line: z.number().int(),
  formula: z.object({ premise: z.array(literalSchema), expected: z.array(literalSchema) }),
  result: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("passed"), witness: assignmentSchema }),
    z.object({ kind: z.literal("impossible") }),
    z.object({
      kind: z.literal("failed"),
      witness: assignmentSchema,
      failures: z.array(z.object({ expected: literalSchema, counterexample: assignmentSchema })),
    }),
  ]),
});

export type PlainInput = { formalization: Formalization; examples: CheckedExample[] };

const cloneOnce = (input: PlainInput): unknown => {
  try {
    return structuredClone(input);
  } catch (error) {
    throw new Error(`規則と例の判定を写せません: ${String(error)}`, { cause: error });
  }
};

const parseExample = (example: unknown, index: number): CheckedExample => {
  const parsed = checkedExampleSchema.safeParse(example);
  if (!parsed.success)
    throw new Error(`${index + 1}番目の例の判定の形が正しくありません: ${parsed.error.message}`);
  return parsed.data;
};

const copiedInputSchema = z.object({
  formalization: formalizationSchema,
  examples: z.array(z.unknown()),
});

// Takes plain data only. structuredClone copies the rules and the verdicts together, so each value
// is read once and an object shared between them stays one object; it drops inherited values and
// refuses functions. The schemas then check the shape, and everything after sees only the copy.
export const plainInput = (input: PlainInput): PlainInput => {
  const copied = copiedInputSchema.safeParse(cloneOnce(input));
  if (!copied.success)
    throw new Error(`規則か例の判定の形が正しくありません: ${copied.error.message}`);
  return {
    formalization: copied.data.formalization,
    examples: copied.data.examples.map(parseExample),
  };
};

// Every claim a verdict makes; the rules and the verdict must come from plainInput.
export const exampleObligations = (
  formalization: Formalization,
  checked: CheckedExample,
): Obligation[] => {
  const { line, formula, result } = checked;
  assertDeclared(formalization, line, formula);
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
