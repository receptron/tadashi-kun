import type { Formalization } from "./schema.js";
import { visibleText } from "./articleList.js";
import { isSingleRuleConflict } from "./explain.js";
import { foldedActPairs } from "./foldedActs.js";
import type { Analysis } from "./solve.js";

// skippedConflicts holds the 1-based numbers of the conflicts Lean was not asked to confirm.
export type LeanSummary = { ok: boolean; skippedConflicts: number[] };
// "stopped": the Lean run threw before giving a verdict. null: Lean was not run at all.
export type LeanOutcome = LeanSummary | "stopped" | null;

export const LEAN_FAILED_SUMMARY =
  "ただし、Lean での確かめが通りませんでした。この結果をそのまま信じずに、作った人に知らせてください。";
export const LEAN_NOT_RUN_SUMMARY = "Lean での確かめは行っていません。";
export const LEAN_STOPPED_SUMMARY =
  "Lean で確かめる途中で止まったので、この結果は Lean では確かめていません（止まった理由は最後に出ます）。";
export const LEAN_RUNNING_MESSAGE = "Lean で結果を確かめています……";

const conflictHeadline = (analysis: Analysis): string => {
  const total = analysis.conflicts.length;
  const single = analysis.conflicts.filter(isSingleRuleConflict).length;
  const found = `結果: 式にした範囲で、矛盾が ${total} 件見つかりました`;
  if (single === 0) return `${found}。`;
  const reason = "示された式が一つだけのものです";
  if (single === total) return `${found}（${total === 1 ? "" : "どれも、"}${reason}）。`;
  return `${found}（うち ${single} 件は、${reason}）。`;
};

const headline = (formalization: Formalization, analysis: Analysis): string => {
  if (analysis.conflicts.length > 0) return conflictHeadline(analysis);
  if (formalization.rules.length === 0)
    return "結果: 式にした規則が一つもないので、矛盾は調べていません。";
  return "結果: 式にした範囲では、矛盾は見つかりませんでした。";
};

const numbered = (conflicts: number[]): string =>
  conflicts.map((number) => `矛盾 ${number}`).join("・");

const confirmedLine = (analysis: Analysis, skipped: number[]): string => {
  if (skipped.length === 0) return "この結果は Lean でも確かめました。";
  if (skipped.length >= analysis.conflicts.length)
    return `Lean での確かめは、どの矛盾についても省きました（${numbered(skipped)}）。`;
  return `この結果は Lean でも確かめました（${numbered(skipped)} は、確かめを省きました）。`;
};

const leanLine = (analysis: Analysis, lean: LeanOutcome): string => {
  if (lean === null) return LEAN_NOT_RUN_SUMMARY;
  if (lean === "stopped") return LEAN_STOPPED_SUMMARY;
  if (!lean.ok) return LEAN_FAILED_SUMMARY;
  return confirmedLine(analysis, lean.skippedConflicts);
};

const leanWentWrong = (lean: LeanOutcome): boolean =>
  lean === "stopped" || (lean !== null && !lean.ok);

// With no rules there is nothing Lean confirmed, so only a Lean problem is worth a line.
const showsLeanLine = (formalization: Formalization, lean: LeanOutcome): boolean =>
  formalization.rules.length > 0 || leanWentWrong(lean);

const labelOf = (formalization: Formalization, id: string): string =>
  formalization.predicates.find((predicate) => predicate.id === id)?.label.trim() ?? "";

// Only a warning: the words alone cannot prove the two are one act, so nothing is refused. The
// terminal keeps line breaks, so the model's words are escaped here to keep each warning one line.
const foldedActWarnings = (formalization: Formalization): string[] =>
  foldedActPairs(formalization).map(({ folded, base }) =>
    visibleText(
      `注意: 述語 ${folded}「${labelOf(formalization, folded)}」は、述語 ${base}「${labelOf(formalization, base)}」に条件を付けた説明に見えます。別の述語として調べるため、ぶつかりを見落とすことがあります。`,
    ),
  );

export const resultSummary = (
  formalization: Formalization,
  analysis: Analysis,
  lean: LeanOutcome,
): string[] => [
  headline(formalization, analysis),
  ...(showsLeanLine(formalization, lean) ? [leanLine(analysis, lean)] : []),
  ...foldedActWarnings(formalization),
];
