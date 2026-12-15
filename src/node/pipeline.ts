import { splitArticles, type Article } from "../core/articles.js";
import { unformalizedArticles } from "../core/coverage.js";
import { detectCandidates, type Tokenize } from "../core/detect.js";
import { DOCUMENT_KIND_NAMES, guessDocumentKind, type DocumentKind } from "../core/documentKind.js";
import { describeAnalysis, describeFormalization } from "../core/explain.js";
import { generateLean } from "../core/lean.js";
import { judgeLeanRun, type LeanRun, type LeanVerdict } from "../core/leanOutput.js";
import { buildFormalizePrompt, buildRefinePrompt } from "../core/prompts.js";
import { candidatesToQuestions, renumberQuestions, toAnswer } from "../core/questions.js";
import { sectionTasks, type SectionTask } from "../core/sections.js";
import { formalizationSchema, type Formalization } from "../core/schema.js";
import { analyze, type Analysis } from "../core/solve.js";
import { hasStaleAnswers, sourceDigest, STALE_ANSWERS_MESSAGE } from "../core/sourceChange.js";
import {
  questionListSchema,
  type Answer,
  type Progress,
  type Question,
  type State,
} from "../core/state.js";
import { validateFormalization } from "../core/validate.js";
import type { GenerateJson } from "./llm.js";

export const MAX_REVISIONS = 3;

export type Io = {
  print: (line: string) => void;
  choose: (question: string, options: string[]) => Promise<string>;
  confirm: (message: string) => Promise<boolean>;
  input: (message: string) => Promise<string>;
};

export type Deps = {
  io: Io;
  save: (state: State) => Promise<void>;
  tokenize: Tokenize;
  generate: GenerateJson | null;
  runLean: ((source: string) => Promise<LeanRun>) | null;
};

export type VerifyResult = { analysis: Analysis; lean: LeanVerdict | null };

const announceKind = (articles: Article[], io: Io): DocumentKind => {
  const kind = guessDocumentKind(articles);
  io.print(`文章の種類: ${DOCUMENT_KIND_NAMES[kind]}（言葉の手がかりから判断しました）`);
  return kind;
};

const freshProgress = (): Progress => ({ questions: [], sectionsRead: 0 });

// Continuing is only offered for the same document: answers to another text would be wrong.
const startingProgress = async (state: State, digest: string, io: Io): Promise<State> => {
  const fresh = { ...state, answers: [], progress: freshProgress() };
  if (state.progress === undefined || state.sourceDigest !== digest) return fresh;
  const answered = `答えた質問 ${state.answers.length} 問`;
  return (await io.confirm(`前回の続きから始めますか？（${answered}）`)) ? state : fresh;
};

const progressOf = (state: State): Progress => state.progress ?? freshProgress();

const readSection = async (
  state: State,
  section: SectionTask,
  generate: GenerateJson,
  deps: Deps,
): Promise<State> => {
  const { questions } = progressOf(state);
  if (section.position.total > 1)
    deps.io.print(
      `区切り ${section.position.index + 1}/${section.position.total} の質問を作っています…`,
    );
  const prompt = buildRefinePrompt(
    section.articles,
    section.candidates,
    section.kind,
    section.position,
  );
  const found = (await generate(questionListSchema, prompt)).questions;
  const progress = {
    questions: [...questions, ...renumberQuestions(found, questions.length)],
    sectionsRead: section.position.index + 1,
  };
  const next = { ...state, progress };
  await deps.save(next);
  return next;
};

const collectQuestions = async (state: State, articles: Article[], deps: Deps): Promise<State> => {
  const kind = announceKind(articles, deps.io);
  const candidates = detectCandidates(articles, deps.tokenize);
  const { generate } = deps;
  if (generate === null)
    return {
      ...state,
      progress: { questions: candidatesToQuestions(candidates), sectionsRead: 1 },
    };
  const tasks = sectionTasks(articles, candidates, kind).slice(progressOf(state).sectionsRead);
  return tasks.reduce<Promise<State>>(
    async (collected, task) => readSection(await collected, task, generate, deps),
    Promise.resolve(state),
  );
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
    const next = { ...current, answers: [...current.answers, answer] };
    await deps.save(next);
    return next;
  }, Promise.resolve(state));
};

const finished = ({ progress: __done, ...state }: State): State => state;

export const askStep = async (text: string, state: State, deps: Deps): Promise<State> => {
  const digest = sourceDigest(text);
  const started = await startingProgress(state, digest, deps.io);
  const base = { ...started, sourceDigest: digest, formalization: null };
  const collected = await collectQuestions(base, splitArticles(text), deps);
  announceCount(collected, deps.io);
  return finished(await askRemaining(collected, deps));
};

const printFormalization = (text: string, formalization: Formalization, io: Io): void => {
  io.print("");
  io.print("条文を次のように読みました:");
  describeFormalization(formalization).forEach((line) => io.print(`  ${line}`));
  formalization.limitations.forEach((line) => io.print(`  （式に入れていないこと）${line}`));
  unformalizedArticles(splitArticles(text), formalization).forEach((article) =>
    io.print(`  （式にしなかった条文）${article.label} ${article.text}`),
  );
};

const reviseOnce = async (
  text: string,
  state: State,
  generate: GenerateJson,
  feedback: string[],
): Promise<Formalization> =>
  generate(formalizationSchema, buildFormalizePrompt(splitArticles(text), state.answers, feedback));

const formalizeRound = async (
  text: string,
  state: State,
  deps: Deps,
  generate: GenerateJson,
  feedback: string[],
  round: number,
): Promise<Formalization> => {
  if (round > MAX_REVISIONS)
    throw new Error(`${MAX_REVISIONS} 回作り直しても読み方が決まりませんでした`);
  const formalization = await reviseOnce(text, state, generate, feedback);
  const problems = validateFormalization(formalization);
  if (problems.length > 0)
    return formalizeRound(text, state, deps, generate, [...feedback, ...problems], round + 1);
  printFormalization(text, formalization, deps.io);
  if (await deps.io.confirm("この読み方で合っていますか？")) return formalization;
  const correction = await deps.io.input("どこが違いますか？");
  return formalizeRound(text, state, deps, generate, [...feedback, correction], round + 1);
};

export const formalizeStep = async (text: string, state: State, deps: Deps): Promise<State> => {
  if (deps.generate === null)
    throw new Error("論理式に直すには言語モデルが要ります（--no-llm は使えません）");
  if (hasStaleAnswers(state, text)) throw new Error(STALE_ANSWERS_MESSAGE);
  const formalization = await formalizeRound(text, state, deps, deps.generate, [], 1);
  return { ...state, sourceDigest: sourceDigest(text), formalization };
};

const printLeanVerdict = (verdict: LeanVerdict, io: Io): void => {
  io.print("");
  io.print(
    verdict.ok
      ? "Lean: 検査を通りました（sorry なし、標準の公理だけ）。"
      : "Lean: 検査を通りませんでした。",
  );
  verdict.theorems.forEach((theorem) => io.print(`  ${theorem.name}: ${theorem.reason}`));
  verdict.problems.forEach((problem) => io.print(`  ${problem}`));
};

const checkWithLean = async (
  formalization: Formalization,
  analysis: Analysis,
  deps: Deps,
): Promise<LeanVerdict | null> => {
  if (deps.runLean === null) return null;
  const document = generateLean(formalization, analysis);
  document.skipped.forEach((skip) =>
    deps.io.print(`Lean: 矛盾 ${skip.conflictIndex + 1} の確認を省きました（${skip.reason}）`),
  );
  const verdict = judgeLeanRun(await deps.runLean(document.source), document.theorems);
  printLeanVerdict(verdict, deps.io);
  return verdict;
};

export const verifyStep = async (state: State, deps: Deps): Promise<VerifyResult> => {
  if (state.formalization === null)
    throw new Error("まだ論理式がありません。先に check を実行してください");
  const problems = validateFormalization(state.formalization);
  if (problems.length > 0) throw new Error(`論理式に問題があります: ${problems.join(" / ")}`);
  const analysis = analyze(state.formalization);
  deps.io.print("");
  describeAnalysis(state.formalization, analysis).forEach((line) => deps.io.print(line));
  return { analysis, lean: await checkWithLean(state.formalization, analysis, deps) };
};

export const exitCodeFor = (result: VerifyResult): number => {
  if (result.lean !== null && !result.lean.ok) return 2;
  return result.analysis.conflicts.length > 0 ? 1 : 0;
};
