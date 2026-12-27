import { describeCombinations } from "../core/combinationReport.js";
import type { PermissionsRun } from "./permissionsStep.js";
import { combinedClashes } from "../core/ruleCombinations.js";
import { anchoredToAsked } from "../core/freshAnswers.js";
import { splitArticles, type Article } from "../core/articles.js";
import type { Carried } from "../core/carryOver.js";
import { lineMarks } from "../core/lineMarks.js";
import { describeUnformalized, unformalizedArticles } from "../core/coverage.js";
import { detectCandidatesByArticle, type Candidate, type Tokenize } from "../core/detect.js";
import { canContinue, isUnfinished, UNFINISHED_MESSAGE } from "../core/plan.js";
import { DOCUMENT_KIND_NAMES, guessDocumentKind, type DocumentKind } from "../core/documentKind.js";
import { writeInLines } from "../core/writeIns.js";
import { describeAnalysis, describeFormalization, describeLimitations } from "../core/explain.js";
import { generateLean, type LeanSkip } from "../core/lean.js";
import { judgeLeanRun, type LeanRun, type LeanVerdict } from "../core/leanOutput.js";
import { LEAN_RUNNING_MESSAGE, resultSummary, type LeanOutcome } from "../core/resultSummary.js";
import { mergeFormalizations, rulesOutside, sectionProblems } from "../core/mergeFormalization.js";
import {
  answersForSections,
  buildFormalizePrompt,
  buildRefinePrompt,
  type Prompt,
} from "../core/prompts.js";
import { candidatesToQuestions, renumberQuestions, toAnswer } from "../core/questions.js";
import { sectionName, sectionTasks, type SectionTask } from "../core/sections.js";
import { formalizationSchema, type Formalization } from "../core/schema.js";
import { analyze, type Analysis } from "../core/solve.js";
import {
  hasStaleAnswers,
  sameSource,
  sourceDigest,
  STALE_ANSWERS_MESSAGE,
} from "../core/sourceChange.js";
import {
  emptyState,
  questionListSchema,
  type Answer,
  type Progress,
  type Question,
  type State,
} from "../core/state.js";
import { sameDescriptions, validateFormalization } from "../core/validate.js";
import type { GenerateJson } from "./llm.js";
import { generateExampleLean, type ExampleLeanSkip } from "../core/exampleLean.js";
import {
  exampleReport,
  examplesFailed,
  runExamples,
  type ExampleOutcome,
  type ExampleRequest,
} from "./exampleCheck.js";

export const MAX_REVISIONS = 3;
const UNSETTLED_MESSAGE = `${MAX_REVISIONS} 回作り直しても読み方が決まりませんでした。条文の書き方を見直してから、もう一度調べてください`;

export type Io = {
  print: (line: string) => void;
  choose: (question: string, options: string[]) => Promise<string>;
  confirm: (message: string) => Promise<boolean>;
  input: (message: string) => Promise<string>;
};

export type Deps = {
  io: Io;
  // Each checkpoint, still carrying progress; the value askStep returns is the final state to keep.
  save?: (state: State) => Promise<void>;
  tokenize: Tokenize;
  generate: GenerateJson | null;
  runLean: ((source: string) => Promise<LeanRun>) | null;
  examples?: ExampleRequest;
  // --pairs: also search the scene of every two conditional rules, reported as warnings only.
  combinations?: boolean;
  // --read-back: after the result is saved, compare the formulas read back with the articles.
  readBack?: (formalization: Formalization, articles: readonly Article[]) => Promise<void>;
  // --permissions: after that, read the permissions (or reuse them) and look for clashes.
  permissions?: (run: PermissionsRun) => Promise<void>;
};

export type VerifyResult = {
  analysis: Analysis;
  lean: LeanVerdict | null;
  examples?: ExampleOutcome | undefined;
};

const announceKind = (articles: Article[], io: Io): DocumentKind => {
  const kind = guessDocumentKind(articles);
  io.print(`文章の種類: ${DOCUMENT_KIND_NAMES[kind]}（言葉の手がかりから判断しました）`);
  return kind;
};

// Continuing is offered only for the same document, made the same way; otherwise the answers
// would not belong to the questions. A fresh start has no progress yet.
const startingProgress = async (state: State, digest: string, deps: Deps): Promise<State> => {
  const { progress: __old, ...fresh } = { ...state, answers: [] };
  if (!sameSource(state.sourceDigest, digest) || !canContinue(state, deps.generate !== null))
    return fresh;
  const answered = `答えた質問 ${state.answers.length} 問`;
  return (await deps.io.confirm(`前回の続きから始めますか？（${answered}）`)) ? state : fresh;
};

const EMPTY_PROGRESS: Progress = {
  questions: [],
  sectionsRead: 0,
  sectionCount: 1,
  byModel: false,
};

const progressOf = (state: State): Progress => state.progress ?? EMPTY_PROGRESS;

const isCollected = (state: State): boolean =>
  state.progress !== undefined && state.progress.sectionsRead >= state.progress.sectionCount;

const saved = async (state: State, deps: Deps): Promise<State> => {
  await deps.save?.(state);
  return state;
};

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// A long document says where it stopped; what came before is already saved, so a rerun continues.
const stopsIn = async <Result>(
  section: SectionTask,
  stage: string,
  saves: boolean,
  work: () => Promise<Result>,
): Promise<Result> => {
  try {
    return await work();
  } catch (error) {
    if (section.position.total === 1) throw error;
    const kept =
      saves && section.position.index > 0
        ? "それまでの区切りの分は保存してあるので、文章を変えずにもう一度実行すると続きから始められます。"
        : "";
    throw new Error(
      `${stage}のが${sectionName(section)}で止まりました。${kept}理由: ${errorText(error)}`,
      {
        cause: error,
      },
    );
  }
};

const readSection = async (
  state: State,
  section: SectionTask,
  generate: GenerateJson,
  deps: Deps,
): Promise<State> => {
  const progress = progressOf(state);
  const { index, total } = section.position;
  if (total > 1) deps.io.print(`区切り ${index + 1}/${total} の質問を作っています…`);
  const prompt = buildRefinePrompt(
    section.articles,
    section.candidates,
    section.kind,
    section.position,
  );
  const read = (
    await stopsIn(section, "質問を作る", deps.save !== undefined, () =>
      generate(questionListSchema, prompt),
    )
  ).questions;
  const found =
    section.position.changedOnly === true ? anchoredToAsked(read, labelsOf(section)) : read;
  // One request keeps the model's own ids, as before; several are numbered across the document.
  const numbered = total > 1 ? renumberQuestions(found, progress.questions.length) : found;
  const questions = [...progress.questions, ...numbered];
  return saved({ ...state, progress: { ...progress, questions, sectionsRead: index + 1 } }, deps);
};

const collectByModel = (
  state: State,
  tasks: SectionTask[],
  generate: GenerateJson,
  deps: Deps,
): Promise<State> => {
  const { questions, sectionsRead } = progressOf(state);
  const progress = { questions, sectionsRead, sectionCount: tasks.length, byModel: true };
  return tasks
    .slice(sectionsRead)
    .reduce<Promise<State>>(
      async (collected, task) => readSection(await collected, task, generate, deps),
      Promise.resolve({ ...state, progress }),
    );
};

const collectQuestions = async (state: State, articles: Article[], deps: Deps): Promise<State> => {
  const kind = announceKind(articles, deps.io);
  if (isCollected(state)) return state;
  const byArticle = detectCandidatesByArticle(articles, deps.tokenize);
  const { generate } = deps;
  if (generate !== null)
    return collectByModel(state, sectionTasks(articles, byArticle, kind), generate, deps);
  const questions = candidatesToQuestions(byArticle.flat());
  const progress = { questions, sectionsRead: 1, sectionCount: 1, byModel: false };
  return saved({ ...state, progress }, deps);
};

const askOne = async (question: Question, position: string, io: Io): Promise<Answer> => {
  io.print("");
  io.print(`${position} [${question.articles.join("・")}] ${question.question}`);
  io.print(`  （${question.reason}）`);
  return toAnswer(question, await io.choose(question.question, question.options));
};

const announceCount = (state: State, io: Io): void => {
  const total = progressOf(state).questions.length;
  io.print(
    total === 0 ? "曖昧な箇所は見つかりませんでした。" : `曖昧な箇所が ${total} つあります。`,
  );
  if (state.answers.length > 0) io.print(`（${state.answers.length} 問は答え済みです）`);
};

const askRemaining = async (state: State, deps: Deps): Promise<State> => {
  const { questions } = progressOf(state);
  return questions.slice(state.answers.length).reduce<Promise<State>>(async (asked, question) => {
    const current = await asked;
    const position = `（${current.answers.length + 1}/${questions.length}）`;
    const answer = await askOne(question, position, deps.io);
    return saved({ ...current, answers: [...current.answers, answer] }, deps);
  }, Promise.resolve(state));
};

const finished = ({ progress: __done, ...state }: State): State => state;

export const askStep = async (
  text: string,
  state: State,
  deps: Deps,
  layout: string | null = null,
): Promise<State> => {
  const digest = sourceDigest(text, layout);
  const { formalizing: __madeFromOldAnswers, ...started } = await startingProgress(
    state,
    digest,
    deps,
  );
  const lines = lineMarks(splitArticles(text));
  const base = { ...started, sourceDigest: digest, lines, formalization: null };
  const collected = await collectQuestions(base, splitArticles(text), deps);
  announceCount(collected, deps.io);
  return finished(await askRemaining(collected, deps));
};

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
type Attempt = {
  request: (feedback: string[]) => Prompt;
  problems: (formalization: Formalization) => string[];
  show: (formalization: Formalization) => void;
};

const formalizeRound = async (
  attempt: Attempt,
  deps: Deps,
  generate: GenerateJson,
  feedback: string[],
  round: number,
): Promise<Formalization> => {
  if (round > MAX_REVISIONS) throw new Error(UNSETTLED_MESSAGE);
  const formalization = await generate(formalizationSchema, attempt.request(feedback));
  const problems = attempt.problems(formalization);
  if (problems.length > 0)
    return formalizeRound(attempt, deps, generate, [...feedback, ...problems], round + 1);
  attempt.show(formalization);
  if (await deps.io.confirm("この読み方で合っていますか？")) return formalization;
  const correction = await deps.io.input("どこが違いますか？");
  return formalizeRound(attempt, deps, generate, [...feedback, correction], round + 1);
};

const labelsOf = (section: SectionTask): string[] =>
  section.articles.map((article) => article.label);

const wholeAttempt = (articles: Article[], answers: Answer[], io: Io): Attempt => ({
  request: (feedback) => buildFormalizePrompt(articles, answers, feedback),
  problems: (formalization) => [
    ...validateFormalization(formalization),
    ...sameDescriptions(formalization),
  ],
  show: (formalization) => printFormalization(articles, formalization, io),
});

// A section's rules may use predicates named in earlier sections, so it is shown with all of them.
const sectionAttempt = (
  section: SectionTask,
  answers: Answer[],
  known: Formalization | null,
  io: Io,
): Attempt => ({
  request: (feedback) =>
    buildFormalizePrompt(section.articles, answers, feedback, {
      position: section.position,
      kind: section.kind,
      known,
    }),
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

const formalizeSection = async (
  state: State,
  section: SectionTask,
  answers: Answer[],
  generate: GenerateJson,
  deps: Deps,
): Promise<State> => {
  const known = state.formalizing?.formalization ?? null;
  const { index, total } = section.position;
  deps.io.print("");
  deps.io.print(`区切り ${index + 1}/${total} を式に直しています…`);
  const attempt = sectionAttempt(section, answers, known, deps.io);
  const read = await stopsIn(section, "式に直す", deps.save !== undefined, () =>
    formalizeRound(attempt, deps, generate, [], 1),
  );
  const formalization = known === null ? read : mergeFormalizations(known, read);
  const formalizing = { formalization, sectionsDone: index + 1, sectionCount: total };
  return saved({ ...state, formalization: null, formalizing }, deps);
};

// Only a version of this tool that cuts sections differently gets here; dropping the saved
// sections unasked would lose confirmed work, so it stops and says how to start over.
const OTHER_CUT_MESSAGE =
  "作りかけの論理式は、区切り方の違う版のただし君で作られたので、続きからは作れません。作り直すには、答えのファイルを別の名前で写してから ask で質問からやり直してください";

// Continuing is offered only for the same text cut the same way; the answers were checked already.
const startingFormalizing = async (state: State, digest: string, deps: Deps): Promise<State> => {
  const { formalizing: partial, ...fresh } = state;
  if (partial === undefined) return state;
  if (!sameSource(state.sourceDigest, digest)) return fresh;
  const done = `${partial.sectionCount} 区切りのうち ${partial.sectionsDone} 区切りを式に直し済み`;
  return (await deps.io.confirm(`式に直すのを、前回の続きから始めますか？（${done}）`))
    ? state
    : fresh;
};

const formalizeSections = async (
  state: State,
  digest: string,
  sections: SectionTask[],
  generate: GenerateJson,
  deps: Deps,
): Promise<Formalization> => {
  const routed = answersForSections(
    sections.map((section) => section.articles),
    state.answers,
  );
  const { lines: __forLaterText, ...continued } = await startingFormalizing(state, digest, deps);
  // The line marks are written with the finished reading, so a half-done one never looks reusable.
  const started = { ...continued, sourceDigest: digest };
  const done = started.formalizing?.sectionsDone ?? 0;
  const last = await sections
    .slice(done)
    .reduce<Promise<State>>(
      async (current, section) =>
        formalizeSection(
          await current,
          section,
          routed[section.position.index] ?? [],
          generate,
          deps,
        ),
      Promise.resolve(started),
    );
  if (last.formalizing === undefined) throw new Error("式に直した区切りがありません");
  return last.formalizing.formalization;
};

const readingOf = (
  text: string,
  digest: string,
  state: State,
  generate: GenerateJson,
  deps: Deps,
): Promise<Formalization> => {
  const articles = splitArticles(text);
  const sections = sectionTasks(articles, [], guessDocumentKind(articles));
  const partial = state.formalizing;
  if (
    partial !== undefined &&
    sameSource(state.sourceDigest, digest) &&
    partial.sectionCount !== sections.length
  )
    throw new Error(OTHER_CUT_MESSAGE);
  return sections.length === 1
    ? formalizeRound(wholeAttempt(articles, state.answers, deps.io), deps, generate, [], 1)
    : formalizeSections(state, digest, sections, generate, deps);
};

export const formalizeStep = async (
  text: string,
  state: State,
  deps: Deps,
  layout: string | null = null,
): Promise<State> => {
  if (deps.generate === null)
    throw new Error("論理式に直すには言語モデルが要ります（--no-llm は使えません）");
  if (isUnfinished(state)) throw new Error(UNFINISHED_MESSAGE);
  if (hasStaleAnswers(state, text, layout)) throw new Error(STALE_ANSWERS_MESSAGE);
  const digest = sourceDigest(text, layout);
  const formalization = await readingOf(text, digest, state, deps.generate, deps);
  const { formalizing: __finished, ...rest } = state;
  return { ...rest, sourceDigest: digest, lines: lineMarks(splitArticles(text)), formalization };
};

const changedTasks = (
  redo: Article[],
  candidatesByArticle: Candidate[][],
  kind: DocumentKind,
): SectionTask[] =>
  sectionTasks(redo, candidatesByArticle, kind).map((task) => ({
    ...task,
    position: { ...task.position, changedOnly: true },
  }));

const askAboutChanged = async (
  redo: Article[],
  kind: DocumentKind,
  generate: GenerateJson,
  deps: Deps,
): Promise<Answer[]> => {
  const tasks = changedTasks(redo, detectCandidatesByArticle(redo, deps.tokenize), kind);
  const collected = await collectByModel(emptyState(""), tasks, generate, deps);
  announceCount(collected, deps.io);
  return (await askRemaining(collected, deps)).answers;
};

const QUESTION_NUMBER = /^q([0-9]+)$/;

// New answers are numbered after every kept one, so no two answers share a number.
const numberedAfter = (kept: readonly Answer[], fresh: readonly Answer[]): Answer[] => {
  const last = Math.max(
    kept.length,
    ...kept.map((answer) => Number(QUESTION_NUMBER.exec(answer.questionId)?.[1] ?? 0)),
  );
  return fresh.map((answer, index) => ({ ...answer, questionId: `q${last + index + 1}` }));
};

const formalizeChanged = (
  redo: Article[],
  kind: DocumentKind,
  answers: Answer[],
  known: Formalization,
  generate: GenerateJson,
  deps: Deps,
): Promise<Formalization> => {
  const tasks = changedTasks(redo, [], kind);
  const routed = answersForSections(
    tasks.map((task) => task.articles),
    answers,
  );
  return tasks.reduce<Promise<Formalization>>(async (current, task) => {
    const sofar = await current;
    deps.io.print("");
    deps.io.print(`変わった条文を式に直しています…（${sectionName(task)}）`);
    const attempt = sectionAttempt(task, routed[task.position.index] ?? [], sofar, deps.io);
    const read = await stopsIn(task, "式に直す", false, () =>
      formalizeRound(attempt, deps, generate, [], 1),
    );
    return mergeFormalizations(sofar, read);
  }, Promise.resolve(known));
};

export const NEEDS_MODEL_FOR_CHANGE =
  "文章が、答えと論理式を保存したときから変わっています。変わった条文を確かめ直すには言語モデルが要ります（--no-llm を外して check を実行してください）";

// Nothing is saved until the end, so a stop partway leaves the previous save as it was.
export const recheckStep = async (
  text: string,
  state: State,
  carried: Carried,
  deps: Deps,
  layout: string | null = null,
): Promise<State> => {
  const { generate } = deps;
  if (generate === null && carried.redo.length > 0) throw new Error(NEEDS_MODEL_FOR_CHANGE);
  const articles = splitArticles(text);
  const kind = announceKind(articles, deps.io);
  const { save: __notPartway, ...quiet } = deps;
  const fresh =
    generate === null || carried.redo.length === 0
      ? []
      : await askAboutChanged(carried.redo, kind, generate, quiet);
  const answers = [...carried.answers, ...numberedAfter(carried.answers, fresh)];
  const formalization =
    generate === null || carried.redo.length === 0
      ? carried.formalization
      : await formalizeChanged(
          carried.redo,
          kind,
          [...carried.answers.filter((answer) => answer.articles.length === 0), ...fresh],
          carried.formalization,
          generate,
          quiet,
        );
  const { progress: __unused, formalizing: __none, ...rest } = state;
  const digest = sourceDigest(text, layout);
  return { ...rest, sourceDigest: digest, lines: lineMarks(articles), answers, formalization };
};

const printLeanVerdict = (verdict: LeanVerdict, io: Io): void => {
  io.print(
    verdict.ok
      ? "Lean: 検査を通りました（sorry なし、標準の公理だけ）。"
      : "Lean: 検査を通りませんでした。",
  );
  verdict.theorems.forEach((theorem) => io.print(`  ${theorem.name}: ${theorem.reason}`));
  verdict.problems.forEach((problem) => io.print(`  ${problem}`));
};

type LeanCheck = { verdict: LeanVerdict; skipped: LeanSkip[]; exampleSkipped: ExampleLeanSkip[] };
type LeanStop = { stopped: unknown };

// The examples' theorems sit in namespaces of their own, so both go to Lean in one file.
const checkWithLean = async (
  formalization: Formalization,
  analysis: Analysis,
  deps: Deps,
  examples: ExampleOutcome | undefined,
): Promise<LeanCheck | LeanStop | null> => {
  if (deps.runLean === null) return null;
  deps.io.print(LEAN_RUNNING_MESSAGE);
  // Generating the evidence can stop too (a search limit); the findings are still shown first.
  try {
    const document = generateLean(formalization, analysis);
    const exampleDocument =
      examples?.kind === "completed" ? generateExampleLean(formalization, examples.checked) : null;
    const source = [document.source, ...(exampleDocument === null ? [] : [exampleDocument.source])];
    const theorems = [...document.theorems, ...(exampleDocument?.theorems ?? [])];
    const verdict = judgeLeanRun(await deps.runLean(source.join("\n")), theorems);
    return { verdict, skipped: document.skipped, exampleSkipped: exampleDocument?.skipped ?? [] };
  } catch (error) {
    return { stopped: error };
  }
};

const leanOutcomeOf = (lean: LeanCheck | LeanStop | null): LeanOutcome => {
  if (lean === null) return null;
  if ("stopped" in lean) return "stopped";
  return {
    ok: lean.verdict.ok,
    skippedConflicts: lean.skipped.map((skip) => skip.conflictIndex + 1),
  };
};

const printLeanDetails = (check: LeanCheck, io: Io): void => {
  io.print("");
  check.skipped.forEach((skip) =>
    io.print(`Lean: 矛盾 ${skip.conflictIndex + 1} の確認を省きました（${skip.reason}）`),
  );
  printLeanVerdict(check.verdict, io);
};

type Outcome = { analysis: Analysis; lean: LeanOutcome; articles: readonly Article[] };

const printResult = (formalization: Formalization, outcome: Outcome, io: Io) => {
  io.print("");
  resultSummary(formalization, outcome.analysis, outcome.lean).forEach((line) => io.print(line));
  io.print("");
  describeAnalysis(formalization, outcome.analysis).forEach((line) => io.print(line));
  describeLimitations(formalization).forEach((line) => io.print(line));
  describeUnformalized(outcome.articles, formalization).forEach((line) => io.print(line));
};

const requireValidFormalization = (state: State): Formalization => {
  if (state.formalization === null)
    throw new Error("まだ論理式がありません。先に check を実行してください");
  const problems = validateFormalization(state.formalization);
  if (problems.length > 0)
    throw new Error(
      `論理式に問題があります: ${problems.join(" / ")}。今回指定したのと同じファイルを指定して formalize を実行し、論理式を作り直してください（formalize が止まったときは、そこに出る手順に従ってください）`,
    );
  return state.formalization;
};

const exampleLeanSkipped = (lean: LeanCheck | LeanStop | null): ExampleLeanSkip[] | null =>
  lean === null || "stopped" in lean || !lean.verdict.ok ? null : lean.exampleSkipped;

type ExamplesRead = { outcome: ExampleOutcome | undefined } | { stopped: unknown };

// Examples are read after the document's own analysis, so nothing is sent for a document that
// cannot be checked; a stop there still leaves that analysis worth showing before the error.
const examplesFor = async (
  formalization: Formalization,
  state: State,
  deps: Deps,
): Promise<ExamplesRead> => {
  if (deps.examples === undefined) return { outcome: undefined };
  try {
    return { outcome: await runExamples(formalization, state.exampleCache, deps.examples) };
  } catch (error) {
    return { stopped: error };
  }
};

// A Lean run that throws still leaves a finished analysis worth showing before the error. The
// articles are the text the formulas were made from; without them, unformalized lines go unlisted.
export const verifyStep = async (
  state: State,
  deps: Deps,
  articles: readonly Article[] = [],
): Promise<VerifyResult> => {
  const formalization = requireValidFormalization(state);
  const analysis = analyze(formalization);
  const read = await examplesFor(formalization, state, deps);
  const examples: ExampleOutcome | undefined = "outcome" in read ? read.outcome : INCOMPLETE;
  const lean =
    examples?.kind === "incomplete"
      ? null
      : await checkWithLean(formalization, analysis, deps, examples);
  printResult(formalization, { analysis, lean: leanOutcomeOf(lean), articles }, deps.io);
  if (deps.combinations === true && formalization.rules.length > 0)
    describeCombinations(formalization, combinedClashes(formalization, analysis)).forEach((line) =>
      deps.io.print(line),
    );
  if (lean !== null && !("stopped" in lean)) printLeanDetails(lean, deps.io);
  if (examples !== undefined)
    exampleReport(formalization, examples, exampleLeanSkipped(lean)).forEach((line) =>
      deps.io.print(line),
    );
  writeInLines(state.answers).forEach((line) => deps.io.print(line));
  if ("stopped" in read) throw read.stopped;
  if (lean !== null && "stopped" in lean) throw lean.stopped;
  return { analysis, lean: lean === null ? null : lean.verdict, examples };
};

const EXAMPLES_FAILED = 3;
const INCOMPLETE: ExampleOutcome = { kind: "incomplete" };

// A check that could not finish (2) outranks a conflict (1), which outranks an example that does
// not hold (3).
export const exitCodeFor = (result: VerifyResult): number => {
  if (result.lean !== null && !result.lean.ok) return 2;
  if (result.examples?.kind === "incomplete") return 2;
  if (result.analysis.conflicts.length > 0) return 1;
  return examplesFailed(result.examples) ? EXAMPLES_FAILED : 0;
};
