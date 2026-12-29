import { z } from "zod";
import { permissionClashes, type PermissionClashes } from "../src/core/permissionClashes.js";
import { isCompleteSearch } from "../src/core/permissionReport.js";
import { quietAssumptions } from "../src/core/scenes.js";
import { permissionSearchVocabulary } from "../src/core/permissionSearch.js";
import { savedPermissions } from "../src/core/savedPermissions.js";
import type { Formalization } from "../src/core/schema.js";
import { analyze, type Analysis } from "../src/core/solve.js";
import type { State } from "../src/core/state.js";

// A case with a clash names the lines it involves: the permission's article first, then the rules'.
export const permissionsExpectationSchema = z
  .object({ clash: z.boolean(), lines: z.array(z.string().min(1)) })
  .strict()
  .refine((expected) => expected.clash === expected.lines.length > 0, {
    message: "clash が true のときだけ lines に条文の番号を書きます",
  });

export type PermissionsExpectation = z.infer<typeof permissionsExpectationSchema>;

// A case with a conflict names the lines it involves; a case without one has lines: [].
export const expectationSchema = z
  .object({
    conflict: z.boolean(),
    lines: z.array(z.string().min(1)),
    permissions: permissionsExpectationSchema.optional(),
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
const articlesOf = (formalization: Formalization, ruleIds: readonly string[]): string[] =>
  ruleIds.flatMap((id) => {
    const rule = formalization.rules.find((candidate) => candidate.id === id);
    return rule === undefined ? [] : [rule.article];
  });

export const conflictLines = (formalization: Formalization, analysis: Analysis): string[][] =>
  analysis.conflicts.map((conflict) => articlesOf(formalization, conflict.ruleIds));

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

// 表せなかった: the reading set the expected permission aside with a marker, so it was not searched.
// あいまい: a marker stands on that article, but so does another permission, so whose is unclear.
export const PERMISSION_VERDICTS = [
  "当たり",
  "見逃し",
  "誤検出",
  "別のぶつかり",
  "表せなかった",
  "あいまい",
] as const;
export type PermissionVerdict = (typeof PERMISSION_VERDICTS)[number];

// The articles of the permissions the reading kept, and of those it set aside with a marker.
export type ReadPermissions = { kept: readonly string[]; setAside: readonly string[] };

const markerVerdict = (target: string, read: ReadPermissions): PermissionVerdict | null => {
  const markers = read.setAside.filter((article) => article === target).length;
  if (markers === 0) return null;
  const kept = read.kept.filter((article) => article === target).length;
  return markers + kept > 1 ? "あいまい" : "表せなかった";
};

// Any clash covering every expected line is a hit, whatever the order; only the permission's own
// article (the first line) can explain a miss by a marker.
export const permissionVerdictFor = (
  expected: PermissionsExpectation,
  found: readonly string[][],
  read: ReadPermissions,
): PermissionVerdict => {
  if (!expected.clash) return found.length === 0 ? "当たり" : "誤検出";
  if (found.some((lines) => covers(lines, expected.lines))) return "当たり";
  const marked = markerVerdict(expected.lines[0] ?? "", read);
  if (marked !== null) return marked;
  return found.length === 0 ? "見逃し" : "別のぶつかり";
};

const NO_PERMISSION_VERDICTS: Record<PermissionVerdict, number> = {
  当たり: 0,
  見逃し: 0,
  誤検出: 0,
  別のぶつかり: 0,
  表せなかった: 0,
  あいまい: 0,
};

export const tallyPermissions = (
  verdicts: readonly PermissionVerdict[],
): Record<PermissionVerdict, number> =>
  verdicts.reduce(
    (counts, verdict) => ({ ...counts, [verdict]: counts[verdict] + 1 }),
    NO_PERMISSION_VERDICTS,
  );

// undecided: check could not search everything, or some permission at all, so a clash may be
// missing from found.
export type ScoredPermissions =
  | {
      verdict: PermissionVerdict;
      found: string[][];
      setAside: string[];
      undecided: boolean;
    }
  | { failure: string };

const undecidedSearch = (analysis: Analysis, result: PermissionClashes): boolean =>
  !isCompleteSearch(result) ||
  result.unexamined.length > 0 ||
  (analysis.assumptions.length > 0 && quietAssumptions(analysis).length === 0);

// The saved permissions are loaded and searched with the same functions check uses.
export const scorePermissions = (
  expected: PermissionsExpectation,
  state: State,
): ScoredPermissions => {
  const formalization = state.formalization;
  if (formalization === null) return { failure: "論理式が保存されていません" };
  const saved = savedPermissions(state.permissions, {
    sourceDigest: state.sourceDigest,
    answers: state.answers,
    formalization,
  });
  if (saved.kind !== "usable") return { failure: `保存した許可を使えません（${saved.kind}）` };
  const vocabulary = permissionSearchVocabulary(formalization, saved);
  const analysis = analyze(formalization);
  const result = permissionClashes(vocabulary, analysis, saved.permissions);
  const found = result.clashes.map((clash) => [
    clash.permission.article,
    ...articlesOf(vocabulary, clash.ruleIds),
  ]);
  const read = {
    kept: saved.permissions.map((permission) => permission.article),
    setAside: saved.unrepresented.map((entry) => entry.article),
  };
  const verdict = permissionVerdictFor(expected, found, read);
  const undecided = saved.permissions.length > 0 && undecidedSearch(analysis, result);
  return { verdict, found, setAside: read.setAside, undecided };
};
