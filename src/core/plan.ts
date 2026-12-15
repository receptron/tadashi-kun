import type { SourceStatus } from "./sourceChange.js";
import type { State } from "./state.js";

export const COMMANDS = ["check", "ask", "formalize", "verify"] as const;

export type Command = (typeof COMMANDS)[number];

export const isCommand = (value: unknown): value is Command =>
  typeof value === "string" && COMMANDS.some((command) => command === value);

export type StepPlan = { ask: boolean; formalize: boolean; verify: boolean; discards: string[] };

const savedWork = (state: State, includeAnswers: boolean): string[] => [
  ...(includeAnswers && state.answers.length > 0
    ? [`保存済みの答え ${state.answers.length} 件`]
    : []),
  ...(state.formalization !== null ? ["保存済みの論理式"] : []),
];

// Questions stopped partway: the next ask or check offers to continue rather than starting over.
export const isUnfinished = (state: State): boolean => state.progress !== undefined;

export const UNFINISHED_MESSAGE =
  "質問の途中で止まっています。答えが足りないまま式は作れないので、ask か check で続きを答えてください";

const resumes = (state: State, source: SourceStatus): boolean =>
  isUnfinished(state) && source !== "changed";

export const planSteps = (
  command: Command,
  state: State,
  source: SourceStatus = "unknown",
): StepPlan => {
  if (command === "ask")
    return {
      ask: true,
      formalize: false,
      verify: false,
      discards: resumes(state, source) ? [] : savedWork(state, true),
    };
  if (command === "formalize")
    return { ask: false, formalize: true, verify: false, discards: savedWork(state, false) };
  if (command === "verify") return { ask: false, formalize: false, verify: true, discards: [] };
  if (source === "changed")
    return { ask: true, formalize: true, verify: true, discards: savedWork(state, true) };
  const hasFormalization = state.formalization !== null;
  return {
    ask: isUnfinished(state) || (!hasFormalization && state.answers.length === 0),
    formalize: !hasFormalization,
    verify: true,
    discards: [],
  };
};
