import { z } from "zod";
import type { Formalization } from "../src/core/schema.js";
import { analyze, type Analysis } from "../src/core/solve.js";
import type { State } from "../src/core/state.js";

// A case with a conflict names the lines it involves; a case without one has lines: [].
export const expectationSchema = z
  .object({
    conflict: z.boolean(),
    lines: z.array(z.string().min(1)),
    note: z.string().optional(),
  })
  .strict()
  .refine((expectation) => expectation.conflict === expectation.lines.length > 0, {
    message: "conflict が true のときだけ lines に条文の番号を書きます",
  });

export type Expectation = z.infer<typeof expectationSchema>;

// A conflict can also surface as a question naming its lines; with --yes the first answer may
// settle it, so the formulas then hold no conflict. That counts, but apart from a conflict found.
export const VERDICTS = ["当たり", "質問で当たり", "見逃し", "別の矛盾", "誤検出"] as const;
export type Verdict = (typeof VERDICTS)[number];

// The lines one conflict involves: the article of every rule it names.
export const conflictLines = (formalization: Formalization, analysis: Analysis): string[][] =>
  analysis.conflicts.map((conflict) =>
    conflict.ruleIds.flatMap((id) => {
      const rule = formalization.rules.find((candidate) => candidate.id === id);
      return rule === undefined ? [] : [rule.article];
    }),
  );

const covers = (found: readonly string[], expected: readonly string[]): boolean =>
  expected.every((line) => found.includes(line));

export const verdictFor = (
  expectation: Expectation,
  found: readonly string[][],
  asked: readonly string[][],
): Verdict => {
  if (!expectation.conflict) return found.length === 0 ? "当たり" : "誤検出";
  if (found.some((lines) => covers(lines, expectation.lines))) return "当たり";
  if (asked.some((lines) => covers(lines, expectation.lines))) return "質問で当たり";
  return found.length === 0 ? "見逃し" : "別の矛盾";
};

const NONE: Record<Verdict, number> = {
  当たり: 0,
  質問で当たり: 0,
  見逃し: 0,
  別の矛盾: 0,
  誤検出: 0,
};

export const tally = (verdicts: readonly Verdict[]): Record<Verdict, number> =>
  verdicts.reduce((counts, verdict) => ({ ...counts, [verdict]: counts[verdict] + 1 }), NONE);

export type Scored = { verdict: Verdict; found: string[][]; rules: number };

// The saved formulas are searched again here, and each answered question counts by its lines.
export const scoreState = (expectation: Expectation, state: State): Scored | null => {
  if (state.formalization === null) return null;
  const found = conflictLines(state.formalization, analyze(state.formalization));
  const asked = state.answers.map((answer) => answer.articles);
  const verdict = verdictFor(expectation, found, asked);
  return { verdict, found, rules: state.formalization.rules.length };
};
