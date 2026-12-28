import { visibleText } from "../core/articleList.js";
import type { Article } from "../core/articles.js";
import { mergeFormalizations, rulesOutside } from "../core/mergeFormalization.js";
import { numberedAfter } from "../core/questions.js";
import {
  chosenReading,
  choseFirst,
  droppedLine,
  noSplitLine,
  leftOutLine,
  NOT_COMPARED_LINE,
  PARTLY_COMPARED_LINE,
  outsideLine,
  questionLines,
  READINGS_DECLINED_LINE,
  READINGS_SEND_QUESTION,
  readingsConsentLines,
  splitAnswer,
  splitQuestion,
  splitWarningLines,
  withoutReplaced,
  type SplitQuestion,
} from "../core/readingQuestions.js";
import { leftOutReadings, readingSplits } from "../core/readingSplits.js";
import { splitWhere, type SectionAt } from "../core/splitPlaces.js";
import { formalizationSchema, type Formalization } from "../core/schema.js";
import type { Answer } from "../core/state.js";
import {
  MAX_REVISIONS,
  UNSETTLED_MESSAGE,
  type Attempt,
  type LaterSections,
} from "./formalizeRound.js";
import type { GenerateJson } from "./llm.js";
import type { Io } from "./pipeline.js";
import { isSendDeclined } from "./sendGate.js";

// One section whose first reading the reader has just confirmed.
export type ReadingTask = {
  articles: Article[];
  known: Formalization | null;
  answers: { section: Answer[]; all: Answer[] };
  section: SectionAt;
  later: LaterSections;
  first: Formalization;
  corrections: string[];
  attempt: Pick<Attempt, "request" | "problems">;
  generate: GenerateJson;
  // Reads the section again with these answers, shown and confirmed as the first reading was.
  redo: (answers: Answer[]) => Promise<Formalization>;
};

export type ReadingResult = { formalization: Formalization; answers: Answer[] };

export type Readings = {
  compare: (task: ReadingTask) => Promise<ReadingResult>;
  notice: (line: string) => void;
};

export type ReadingsDeps = { io: Io; count: number; yes: boolean };

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// Not shown and not confirmed: only a shape problem is sent back, as for the first reading.
const rereadRound = async (
  task: ReadingTask,
  feedback: string[],
  round: number,
): Promise<Formalization> => {
  if (round > MAX_REVISIONS) throw new Error(UNSETTLED_MESSAGE);
  const reading = await task.generate(formalizationSchema, task.attempt.request(feedback));
  const labels = task.articles.map((article) => article.label);
  const problems = [...task.attempt.problems(reading), ...rulesOutside(labels, reading)];
  if (problems.length === 0) return reading;
  return rereadRound(task, [...feedback, ...problems], round + 1);
};

type Reread = { readings: Formalization[]; failures: string[] };

// A reading that cannot be made is left out; stopping the send is still a stop.
const readAgain = (task: ReadingTask, times: number): Promise<Reread> =>
  Array.from({ length: times }).reduce<Promise<Reread>>(
    async (sofar, __unused) => {
      const done = await sofar;
      try {
        const reading = await rereadRound(task, task.corrections, 1);
        return { ...done, readings: [...done.readings, reading] };
      } catch (error) {
        if (isSendDeclined(error)) throw error;
        return { ...done, failures: [...done.failures, errorText(error)] };
      }
    },
    Promise.resolve({ readings: [], failures: [] }),
  );

// The labels of earlier sections' predicates are needed to compare and to show a section's rules.
const withKnown = (known: Formalization | null, reading: Formalization): Formalization =>
  known === null
    ? reading
    : { ...reading, predicates: mergeFormalizations(known, reading).predicates };

// Later sections are counted with every predicate known so far; they will know more by then.
const passChars = (task: ReadingTask): number => {
  const knownNow = task.known === null ? task.first : mergeFormalizations(task.known, task.first);
  const later = task.later.requests(knownNow).reduce((sum, prompt) => sum + prompt.user.length, 0);
  return task.attempt.request(task.corrections).user.length + later;
};

type Chosen = { question: SplitQuestion; reading: string; first: boolean };

const askSplit = async (question: SplitQuestion, io: Io): Promise<Chosen> => {
  questionLines(question)
    .map(visibleText)
    .forEach((line) => io.print(line));
  const chosen = await io.choose(question.question, question.options);
  return {
    question,
    reading: chosenReading(question, chosen),
    first: choseFirst(question, chosen),
  };
};

const askAll = (questions: readonly SplitQuestion[], io: Io): Promise<Chosen[]> =>
  questions.reduce<Promise<Chosen[]>>(
    async (asked, question) => [...(await asked), await askSplit(question, io)],
    Promise.resolve([]),
  );

const answered = async (
  task: ReadingTask,
  questions: readonly SplitQuestion[],
  io: Io,
): Promise<ReadingResult> => {
  const chosen = await askAll(questions, io);
  const fresh = chosen.map((choice) => splitAnswer(choice.question, choice.reading));
  const kept = withoutReplaced(task.answers.all, fresh);
  const numbered = numberedAfter(kept, fresh);
  const answers = [...kept, ...numbered];
  if (chosen.every((choice) => choice.first)) return { formalization: task.first, answers };
  const sectionAnswers = [...withoutReplaced(task.answers.section, fresh), ...numbered];
  return { formalization: await task.redo(sectionAnswers), answers };
};

const compared = async (task: ReadingTask, deps: ReadingsDeps): Promise<ReadingResult> => {
  const kept = { formalization: task.first, answers: task.answers.all };
  const { readings, failures } = await readAgain(task, deps.count - 1);
  if (failures.length > 0) deps.io.print(visibleText(droppedLine(failures.length, failures)));
  if (readings.length === 0) {
    deps.io.print(NOT_COMPARED_LINE);
    return kept;
  }
  const all = [task.first, ...readings].map((reading) => withKnown(task.known, reading));
  const splits = readingSplits(all, task.articles);
  const leftOut = leftOutReadings(all, task.articles);
  leftOut.forEach((item) => deps.io.print(visibleText(leftOutLine(item))));
  const outside = splits.filter((split) => split.place.kind === "outside");
  if (outside.length > 0)
    deps.io.print(visibleText(outsideLine(outside.map((split) => split.article))));
  const questions = splits
    .filter((split) => split.place.kind !== "outside")
    .map((split) => splitQuestion(split, all, splitWhere(split, task.section)));
  if (splits.length === 0) {
    const whole = leftOut.length === 0 && failures.length === 0;
    deps.io.print(whole ? noSplitLine(all.length) : PARTLY_COMPARED_LINE);
    return kept;
  }
  if (questions.length === 0) return kept;
  if (deps.yes) {
    splitWarningLines(questions)
      .map(visibleText)
      .forEach((line) => deps.io.print(line));
    return kept;
  }
  return answered(task, questions, deps.io);
};

// Asked once, before the first extra request; declining turns the comparison off for the run.
export const createReadings = (deps: ReadingsDeps): Readings => {
  const decision: { pending: Promise<boolean> | null } = { pending: null };
  const consent = async (task: ReadingTask): Promise<boolean> => {
    const plan = {
      count: deps.count,
      sections: task.later.count + 1,
      yes: deps.yes,
      chars: passChars(task),
    };
    readingsConsentLines(plan).forEach((line) => deps.io.print(line));
    const agreed = await deps.io.confirm(READINGS_SEND_QUESTION);
    if (!agreed) deps.io.print(READINGS_DECLINED_LINE);
    return agreed;
  };
  return {
    compare: async (task) => {
      decision.pending ??= consent(task);
      if (!(await decision.pending))
        return { formalization: task.first, answers: task.answers.all };
      return compared(task, deps);
    },
    notice: (line) => deps.io.print(line),
  };
};
