import { visibleText } from "../core/articleList.js";
import { cachedFormula, type ExampleCache, type Translated } from "../core/exampleCache.js";
import { describeReading, describeTranslationProblem } from "../core/exampleReadback.js";
import { exampleGenerationSchema } from "../core/exampleReply.js";
import {
  buildExamplesPrompt,
  distinctTexts,
  exampleId,
  readExampleReply,
  type ExampleTranslation,
} from "../core/exampleTranslation.js";
import type { ExampleSource } from "../core/examples.js";
import type { Formalization } from "../core/schema.js";
import type { GenerateJson } from "./llm.js";
import type { Io } from "./pipeline.js";

export type ExampleDeps = {
  io: Io;
  // --no-llm: a missing translation stops the check instead of being asked for.
  offline: boolean;
  // Made only when something has to be sent, so a check that uses only saved readings needs no model.
  getGenerator: () => GenerateJson;
  confirmSend: (missing: ExampleSource[]) => Promise<boolean>;
  fileLabel: string;
};

export type PreparedExamples =
  { kind: "ready"; translated: Translated[]; fresh: Translated[] } | { kind: "incomplete" };

const INCOMPLETE: PreparedExamples = { kind: "incomplete" };
const OFFLINE_HINT = "--no-llm を外して check を実行してください";
const CONFIRM_READING = "この読み方で例を確かめますか？";

const askOnce = async (
  formalization: Formalization,
  sources: ExampleSource[],
  generate: GenerateJson,
): Promise<ExampleTranslation[]> => {
  const ids = distinctTexts(sources).map((__, index) => exampleId(index));
  const reply = await generate(
    exampleGenerationSchema(ids),
    buildExamplesPrompt(formalization, sources),
  );
  return readExampleReply(formalization, sources, reply);
};

// Model text and file names may hold line breaks; each printed line stays one line on screen.
const show = (io: Io, lines: string[]): void =>
  lines.forEach((line) => io.print(visibleText(line)));

const problemLines = (misses: ExampleSource[], translations: ExampleTranslation[]): string[] =>
  translations.flatMap((translation, index) =>
    describeTranslationProblem(misses[index], translation),
  );

const settledProblems = (misses: ExampleSource[], first: ExampleTranslation[]): string[] =>
  misses.flatMap((source, index) =>
    first[index].kind === "missing" ? [] : describeTranslationProblem(source, first[index]),
  );

// Examples with no usable answer are asked about once more, alone; every other answer is kept,
// and a refusal already given is still reported if that second request fails.
const translateMisses = async (
  formalization: Formalization,
  misses: ExampleSource[],
  generate: GenerateJson,
  io: Io,
): Promise<ExampleTranslation[]> => {
  const first = await askOnce(formalization, misses, generate);
  const unanswered = misses.filter((__, index) => first[index].kind === "missing");
  if (unanswered.length === 0) return first;
  try {
    const second = await askOnce(formalization, unanswered, generate);
    const retried = new Map(unanswered.map((source, index) => [source, second[index]]));
    return misses.map((source, index) => retried.get(source) ?? first[index]);
  } catch (error) {
    show(io, settledProblems(misses, first));
    throw error;
  }
};

const reportOffline = (misses: ExampleSource[], deps: ExampleDeps): void => {
  show(deps.io, [
    ...misses.map(
      (source) =>
        `${deps.fileLabel} ${source.line}行目: 今の述語で使える例の読み方が保存されていません`,
    ),
    OFFLINE_HINT,
  ]);
};

const printReadings = (
  formalization: Formalization,
  translated: Translated[],
  fresh: Set<ExampleSource>,
  io: Io,
): void => {
  show(io, [
    "利用者の例を次のように読みました。",
    ...translated.flatMap((reading) =>
      describeReading(formalization, reading, !fresh.has(reading.source)),
    ),
  ]);
};

const accepted = (translations: ExampleTranslation[], misses: ExampleSource[]): Translated[] =>
  translations.flatMap((translation, index) =>
    translation.kind === "translated"
      ? [{ source: misses[index], formula: translation.formula }]
      : [],
  );

const freshTranslations = async (
  formalization: Formalization,
  misses: ExampleSource[],
  deps: ExampleDeps,
): Promise<Translated[] | null> => {
  if (deps.offline) {
    reportOffline(misses, deps);
    return null;
  }
  if (!(await deps.confirmSend(misses))) return null;
  const translations = await translateMisses(formalization, misses, deps.getGenerator(), deps.io);
  const problems = problemLines(misses, translations);
  show(deps.io, problems);
  return problems.length > 0 ? null : accepted(translations, misses);
};

// Every example gets a reading, from what was saved under the current vocabulary or from the model;
// any example left without one makes the whole set incomplete, and nothing new is kept.
export const prepareExamples = async (
  formalization: Formalization,
  sources: ExampleSource[],
  cache: ExampleCache | undefined,
  deps: ExampleDeps,
): Promise<PreparedExamples> => {
  const saved = sources.flatMap((source) => {
    const formula = cachedFormula(cache, formalization, source);
    return formula === null ? [] : [{ source, formula }];
  });
  const savedSources = new Set(saved.map((reading) => reading.source));
  const misses = sources.filter((source) => !savedSources.has(source));
  const fresh = misses.length === 0 ? [] : await freshTranslations(formalization, misses, deps);
  if (fresh === null) return INCOMPLETE;
  const bySource = new Map([...saved, ...fresh].map((reading) => [reading.source, reading]));
  const translated = sources.flatMap((source) => bySource.get(source) ?? []);
  printReadings(
    formalization,
    translated,
    new Set(fresh.map((reading) => reading.source)),
    deps.io,
  );
  if (fresh.length > 0 && !(await deps.io.confirm(CONFIRM_READING))) return INCOMPLETE;
  return { kind: "ready", translated, fresh };
};
