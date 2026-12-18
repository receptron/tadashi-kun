import { visibleText } from "./articleList.js";
import type { SourceStatus } from "./sourceChange.js";
import type { State } from "./state.js";
import type { Formalization } from "./schema.js";
import { validateFormalization } from "./validate.js";

const RUN_CHECK_FIRST = "先に、同じ文章のファイルを指定して check を実行してください";

export type RewriteInput = {
  state: State;
  status: SourceStatus;
  sourceProblem: string | null;
  usesModel: boolean;
  stateName: string;
};

const CONFLICT_EXIT_CODE = 1;
const UNUSABLE_REPLY_EXIT_CODE = 2;

// A rewrite rests on the answers and conflicts of this very text, so only a finished check will do.
export const rewriteRefusal = (input: RewriteInput): string | null => {
  if (input.sourceProblem !== null) return input.sourceProblem;
  if (!input.usesModel) return "書き直し案を作るには言語モデルが要ります（--no-llm は使えません）";
  if (input.state.progress !== undefined || input.state.formalizing !== undefined)
    return `調べる途中で止まっているので、書き直し案を作れません。${RUN_CHECK_FIRST}`;
  if (input.state.formalization === null)
    return `まだ調べていないので、書き直し案を作れません。${RUN_CHECK_FIRST}`;
  if (input.status === "changed")
    return `文章が、調べたときから変わっているので、書き直し案を作れません。${RUN_CHECK_FIRST}`;
  if (input.status === "unknown")
    return `保存した答えのファイル（${visibleText(input.stateName)}）には、どの文章を調べたかの記録がないので、書き直し案を作れません。そのファイルを別の場所に移してから、同じ文章のファイルを指定して check をもう一度実行してください`;
  const problems = validateFormalization(input.state.formalization);
  if (problems.length > 0)
    return `保存した論理式に問題があるので、書き直し案を作れません（${problems.join(" / ")}）。同じ文章のファイルを指定して formalize を実行し、論理式を作り直してください`;
  return null;
};

// With nothing applied the document is as checked: its conflicts still decide the exit code.
export const unchangedExitCode = (skipped: number, conflicts: number): number => {
  if (skipped > 0) return UNUSABLE_REPLY_EXIT_CODE;
  return conflicts > 0 ? CONFLICT_EXIT_CODE : 0;
};

// The saved formula is checked before it is trusted; validateFormalization says what is wrong.
export const checkedFormalization = (state: State): Formalization | null => {
  const formalization = state.formalization;
  if (formalization === null) return null;
  return validateFormalization(formalization).length === 0 ? formalization : null;
};

export type RewriteFiles = { rewrite: string; changes: string; rewriteState: string };

const EXTENSION = /\.[^./\\]+$/;

export const rewriteFiles = (source: string): RewriteFiles => {
  const base = source.replace(EXTENSION, "");
  return {
    rewrite: `${base}.書き直し案.txt`,
    changes: `${base}.変更点.md`,
    rewriteState: `${base}.書き直し案.tadashi.json`,
  };
};

// After the draft is saved, running rewrite again stops at its own files, so point at check instead.
export const resumeAdvice = (draft: string): string =>
  `書き直し案は保存してあります。続きは rewrite ではなく、書き直し案のファイル（${visibleText(draft)}）を指定して check を実行してください（rewrite をもう一度実行すると、前に作ったファイルがあるので止まります）`;
