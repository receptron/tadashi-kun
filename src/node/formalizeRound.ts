import type { Article } from "../core/articles.js";
import { describeFormalization } from "../core/explain.js";
import { unformalizedArticles } from "../core/coverage.js";
import { mergeFormalizations, rulesOutside, sectionProblems } from "../core/mergeFormalization.js";
import { buildFormalizePrompt, type Prompt } from "../core/prompts.js";
import type { SectionTask } from "../core/sections.js";
import { formalizationSchema, type Formalization } from "../core/schema.js";
import type { Answer } from "../core/state.js";
import { sameDescriptions, validateFormalization } from "../core/validate.js";
import type { GenerateJson } from "./llm.js";
import type { Deps, Io } from "./pipeline.js";
import { sentAnswers, type SectionAt } from "../core/splitPlaces.js";

// The sections still to be read after this one, and what each would be sent knowing these predicates.
export type LaterSections = { count: number; requests: (known: Formalization) => Prompt[] };

export const MAX_REVISIONS = 3;
export const UNSETTLED_MESSAGE = `${MAX_REVISIONS} 回作り直しても読み方が決まりませんでした。条文の書き方を見直してから、もう一度調べてください`;

const printFormalization = (articles: Article[], formalization: Formalization, io: Io): void => {
  io.print("");
  io.print("条文を次のように読みました:");
  describeFormalization(formalization).forEach((line) => io.print(`  ${line}`));
  formalization.limitations.forEach((line) => io.print(`  （式に入れていないこと）${line}`));
  unformalizedArticles(articles, formalization).forEach((article) =>
    io.print(`  （式にしなかった条文）${article.label} ${article.text}`),
  );
};

// One reading to settle: how to ask for it, what must be fixed in it, and how to show it.
export type Attempt = {
  request: (feedback: string[]) => Prompt;
  problems: (formalization: Formalization) => string[];
  show: (formalization: Formalization) => void;
};

// What the reader typed is kept apart from the shape problems, so other readings get only that.
type Settled = { formalization: Formalization; corrections: string[] };

const settleRound = async (
  attempt: Attempt,
  deps: Deps,
  generate: GenerateJson,
  feedback: string[],
  round: number,
  corrections: string[] = [],
): Promise<Settled> => {
  if (round > MAX_REVISIONS) throw new Error(UNSETTLED_MESSAGE);
  const formalization = await generate(formalizationSchema, attempt.request(feedback));
  const problems = attempt.problems(formalization);
  if (problems.length > 0)
    return settleRound(attempt, deps, generate, [...feedback, ...problems], round + 1, corrections);
  attempt.show(formalization);
  if (await deps.io.confirm("この読み方で合っていますか？")) return { formalization, corrections };
  const correction = await deps.io.input("どこが違いますか？");
  const typed = [...corrections, correction];
  return settleRound(attempt, deps, generate, [...feedback, correction], round + 1, typed);
};

export const formalizeRound = async (
  attempt: Attempt,
  deps: Deps,
  generate: GenerateJson,
  feedback: string[],
  round: number,
): Promise<Formalization> =>
  (await settleRound(attempt, deps, generate, feedback, round)).formalization;

export type SectionReading = {
  attemptWith: (answers: Answer[]) => Attempt;
  articles: Article[];
  known: Formalization | null;
  answers: { section: Answer[]; all: Answer[] };
  section: SectionAt;
  later: LaterSections;
};

export type Reading = { formalization: Formalization; answers: Answer[] };

// With --readings, the confirmed reading is compared with more; otherwise it is kept as it was.
export const settledReading = async (
  input: SectionReading,
  generate: GenerateJson,
  deps: Deps,
): Promise<Reading> => {
  const settled = await settleRound(
    input.attemptWith(input.answers.section),
    deps,
    generate,
    [],
    1,
  );
  if (deps.readings === undefined)
    return { formalization: settled.formalization, answers: input.answers.all };
  const redo = (
    answers: Answer[],
    shown: (draft: Formalization) => void,
  ): Promise<Formalization> => {
    const attempt = input.attemptWith(answers);
    const showThenCheck = (draft: Formalization): void => {
      attempt.show(draft);
      shown(draft);
    };
    return formalizeRound(
      { ...attempt, show: showThenCheck },
      deps,
      generate,
      settled.corrections,
      1,
    );
  };
  return deps.readings.compare({
    articles: input.articles,
    known: input.known,
    answers: input.answers,
    section: input.section,
    later: input.later,
    first: settled.formalization,
    corrections: settled.corrections,
    attempt: input.attemptWith(input.answers.section),
    generate,
    redo,
  });
};

export const labelsOf = (section: SectionTask): string[] =>
  section.articles.map((article) => article.label);

export const wholeAttempt = (
  articles: Article[],
  answers: Answer[],
  io: Io,
  whole: SectionAt,
): Attempt => ({
  request: (feedback) => buildFormalizePrompt(articles, sentAnswers(whole, answers), feedback),
  problems: (formalization) => [
    ...validateFormalization(formalization),
    ...sameDescriptions(formalization),
  ],
  show: (formalization) => printFormalization(articles, formalization, io),
});

// A section's rules may use predicates named in earlier sections, so it is shown with all of them.
export const sectionAttempt = (
  section: SectionTask,
  answers: Answer[],
  known: Formalization | null,
  io: Io,
  at: SectionAt | null = null,
): Attempt => ({
  request: (feedback) =>
    buildFormalizePrompt(
      section.articles,
      at === null ? answers : sentAnswers(at, answers),
      feedback,
      {
        position: section.position,
        kind: section.kind,
        known,
      },
    ),
  problems: (formalization) => [
    ...sectionProblems(known, formalization),
    ...(section.position.changedOnly === true
      ? rulesOutside(labelsOf(section), formalization)
      : []),
  ],
  show: (formalization) =>
    printFormalization(
      section.articles,
      known === null
        ? formalization
        : { ...formalization, predicates: mergeFormalizations(known, formalization).predicates },
      io,
    ),
});
