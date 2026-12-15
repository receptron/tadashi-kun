import type { SourceStatus } from "./sourceChange.js";
import type { State } from "./state.js";

export const COMMANDS = ["check", "ask", "formalize", "verify"] as const;

export type Command = (typeof COMMANDS)[number];

export const isCommand = (value: unknown): value is Command =>
  typeof value === "string" && COMMANDS.some((command) => command === value);

export type StepPlan = { ask: boolean; formalize: boolean; verify: boolean; discards: string[] };

const madeQuestions = (state: State): string[] => {
  const { progress } = state;
  if (progress === undefined || progress.sectionsRead === 0) return [];
  return [
    `作りかけの質問（${progress.sectionCount} 区切りのうち ${progress.sectionsRead} 区切り分）`,
  ];
};

// Made from the saved answers, so it goes when they go; formalize alone offers to continue it.
const madeFormulas = (state: State): string[] => {
  const { formalizing } = state;
  if (formalizing === undefined) return [];
  return [
    `作りかけの論理式（${formalizing.sectionCount} 区切りのうち ${formalizing.sectionsDone} 区切り分）`,
  ];
};

const savedWork = (state: State, includeAnswers: boolean): string[] => [
  ...(includeAnswers && state.answers.length > 0
    ? [`保存済みの答え ${state.answers.length} 件`]
    : []),
  ...(includeAnswers ? [...madeQuestions(state), ...madeFormulas(state)] : []),
  ...(state.formalization !== null ? ["保存済みの論理式"] : []),
];

// Questions stopped partway: the next ask or check offers to continue rather than starting over.
export const isUnfinished = (state: State): boolean => state.progress !== undefined;

export const UNFINISHED_MESSAGE =
  "質問の途中で止まっています。答えが足りないまま式は作れないので、ask か check で続きを答えてください";

// Questions half made one way cannot be finished the other way (with or without the model):
// the two lists differ, so the saved answers would no longer line up with the questions.
export const canContinue = (state: State, usesModel: boolean): boolean => {
  const { progress } = state;
  if (progress === undefined) return false;
  return progress.sectionsRead >= progress.sectionCount || progress.byModel === usesModel;
};

// Only a text known to be the same continues: an unreadable or missing digest could be another one.
const resumes = (state: State, source: SourceStatus, usesModel: boolean): boolean =>
  canContinue(state, usesModel) && source === "unchanged";

// A half-made formula continues only on the text it was made from; any other run replaces it.
const unusableFormula = (state: State, source: SourceStatus): string[] =>
  source === "unchanged" ? [] : madeFormulas(state);

export const planSteps = (
  command: Command,
  state: State,
  source: SourceStatus = "unknown",
  usesModel = true,
): StepPlan => {
  if (command === "ask")
    return {
      ask: true,
      formalize: false,
      verify: false,
      discards: resumes(state, source, usesModel) ? [] : savedWork(state, true),
    };
  if (command === "formalize")
    return {
      ask: false,
      formalize: true,
      verify: false,
      discards: [...savedWork(state, false), ...unusableFormula(state, source)],
    };
  if (command === "verify") return { ask: false, formalize: false, verify: true, discards: [] };
  if (source === "changed")
    return { ask: true, formalize: true, verify: true, discards: savedWork(state, true) };
  const hasFormalization = state.formalization !== null;
  const unfinished = isUnfinished(state);
  return {
    // A half-made formula means the questions were finished, even when there were none to answer.
    ask:
      unfinished ||
      (!hasFormalization && state.answers.length === 0 && state.formalizing === undefined),
    formalize: unfinished || !hasFormalization,
    verify: true,
    discards:
      unfinished && !resumes(state, source, usesModel)
        ? savedWork(state, true)
        : unusableFormula(state, source),
  };
};
