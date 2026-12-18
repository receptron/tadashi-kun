import type { Formalization } from "./schema.js";
import type { Analysis } from "./solve.js";

// skippedConflicts holds the 1-based numbers of the conflicts Lean was not asked to confirm.
export type LeanSummary = { ok: boolean; skippedConflicts: number[] };

export const LEAN_FAILED_SUMMARY =
  "ただし、Lean での確かめが通りませんでした。この結果をそのまま信じずに、作った人に知らせてください。";
export const LEAN_NOT_RUN_SUMMARY = "Lean での確かめは行っていません。";
export const LEAN_RUNNING_MESSAGE = "Lean で結果を確かめています……";

const headline = (formalization: Formalization, analysis: Analysis): string => {
  if (analysis.conflicts.length > 0)
    return `結果: 条文どうしの矛盾が ${analysis.conflicts.length} 件見つかりました。`;
  if (formalization.rules.length === 0)
    return "結果: 式にした規則が一つもないので、矛盾は調べていません。";
  return "結果: 式にした範囲では、矛盾は見つかりませんでした。";
};

const leanLine = (lean: LeanSummary | null): string => {
  if (lean === null) return LEAN_NOT_RUN_SUMMARY;
  if (!lean.ok) return LEAN_FAILED_SUMMARY;
  if (lean.skippedConflicts.length === 0) return "この結果は Lean でも確かめました。";
  const skipped = lean.skippedConflicts.map((number) => `矛盾 ${number}`).join("・");
  return `この結果は Lean でも確かめました（${skipped} は、確かめを省きました）。`;
};

// With no rules there is nothing Lean confirmed, so only its failure is worth a line.
const showsLeanLine = (formalization: Formalization, lean: LeanSummary | null): boolean =>
  formalization.rules.length > 0 || (lean !== null && !lean.ok);

export const resultSummary = (
  formalization: Formalization,
  analysis: Analysis,
  lean: LeanSummary | null,
): string[] => [
  headline(formalization, analysis),
  ...(showsLeanLine(formalization, lean) ? [leanLine(lean)] : []),
];
