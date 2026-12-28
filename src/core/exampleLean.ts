import {
  exampleObligations,
  plainInput,
  type CheckedExample,
  type Claim,
} from "./exampleEvidence.js";
import {
  caseSplitLimitReason,
  modelProof,
  predicatesIn,
  printAxioms,
  refutationTheorem,
  type LeanTheorem,
} from "./lean.js";
import { commentText } from "./leanComment.js";
import { comparisonsOf } from "./quantities.js";
import type { Assumption, Formalization } from "./schema.js";
import type { Assignment } from "./search.js";
import { minimizeConflict } from "./solve.js";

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

// The rules and the situation cannot hold for one entity; only the rules that matter are assumed.
const ruledOut = (formalization: Formalization, claim: Claim): Piece => {
  const assumption: Assumption = {
    id: "situation'",
    description: claim.description,
    literals: claim.literals,
  };
  // The situation alone may already be too wide; finding the rules that matter costs more searches.
  const tooWide = caseSplitLimitReason(predicatesIn([], assumption).length);
  if (tooWide !== null) return { ...empty, skipped: [{ line: claim.line, reason: tooWide }] };
  const comparisons = comparisonsOf(formalization);
  const rules = minimizeConflict(formalization.rules, assumption, comparisons);
  const reason = caseSplitLimitReason(predicatesIn(rules, assumption).length);
  if (reason !== null) return { ...empty, skipped: [{ line: claim.line, reason }] };
  return {
    lines: refutationTheorem(claim.name, rules, assumption, comparisons),
    theorems: [{ name: claim.name, kind: "refutation" }],
    skipped: [],
  };
};

// One entity, as the search found it, meets every rule and the situation.
const happens = (formalization: Formalization, claim: Claim, entity: Assignment): Piece => ({
  lines: [
    `-- ${commentText(claim.description)}`,
    `namespace ${claim.name}`,
    ...modelProof(formalization, [entity], [claim.literals], "holds"),
    `end ${claim.name}`,
    "",
  ],
  theorems: [{ name: `${claim.name}.holds`, kind: "model" }],
  skipped: [],
});

const examplePiece = (formalization: Formalization, checked: CheckedExample): Piece =>
  joinPieces(
    exampleObligations(formalization, checked).map((obligation) =>
      obligation.kind === "happens"
        ? happens(formalization, obligation.claim, obligation.entity)
        : ruledOut(formalization, obligation.claim),
    ),
  );

// A Lean file with a theorem for each claim a verdict makes; a claim too wide to case-split on is
// listed in skipped instead, and the caller must not count it as checked.
export const generateExampleLean = (
  givenFormalization: Formalization,
  givenExamples: CheckedExample[],
): ExampleLeanDocument => {
  const { formalization, examples } = plainInput({
    formalization: givenFormalization,
    examples: givenExamples,
  });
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
