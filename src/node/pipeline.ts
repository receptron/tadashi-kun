import { splitArticles, type Article } from "../core/articles.js";
import { unformalizedArticles } from "../core/coverage.js";
import { detectCandidates, type Tokenize } from "../core/detect.js";
import { DOCUMENT_KIND_NAMES, guessDocumentKind } from "../core/documentKind.js";
import { describeAnalysis, describeFormalization } from "../core/explain.js";
import { generateLean } from "../core/lean.js";
import { judgeLeanRun, type LeanRun, type LeanVerdict } from "../core/leanOutput.js";
import { buildFormalizePrompt, buildRefinePrompt } from "../core/prompts.js";
import { candidatesToQuestions, toAnswer } from "../core/questions.js";
import { formalizationSchema, type Formalization } from "../core/schema.js";
import { analyze, type Analysis } from "../core/solve.js";
import { hasStaleAnswers, sourceDigest, STALE_ANSWERS_MESSAGE } from "../core/sourceChange.js";
import { questionListSchema, type Answer, type Question, type State } from "../core/state.js";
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
  tokenize: Tokenize;
  generate: GenerateJson | null;
  runLean: ((source: string) => Promise<LeanRun>) | null;
};

export type VerifyResult = { analysis: Analysis; lean: LeanVerdict | null };

const findQuestions = async (articles: Article[], deps: Deps): Promise<Question[]> => {
  const kind = guessDocumentKind(articles);
  deps.io.print(`文章の種類: ${DOCUMENT_KIND_NAMES[kind]}（言葉の手がかりから判断しました）`);
  const candidates = detectCandidates(articles, deps.tokenize);
  if (deps.generate === null) return candidatesToQuestions(candidates);
  const prompt = buildRefinePrompt(articles, candidates, kind);
  return (await deps.generate(questionListSchema, prompt)).questions;
};

const askOne = async (question: Question, io: Io): Promise<Answer> => {
  io.print("");
  io.print(`[${question.articles.join("・")}] ${question.question}`);
  io.print(`  （${question.reason}）`);
  return toAnswer(question, await io.choose(question.question, question.options));
};

export const askStep = async (text: string, state: State, deps: Deps): Promise<State> => {
  const questions = await findQuestions(splitArticles(text), deps);
  deps.io.print(
    questions.length === 0
      ? "曖昧な箇所は見つかりませんでした。"
      : `曖昧な箇所が ${questions.length} つあります。`,
  );
  const answers = await questions.reduce<Promise<Answer[]>>(
    async (collected, question) => [...(await collected), await askOne(question, deps.io)],
    Promise.resolve([]),
  );
  return { ...state, sourceDigest: sourceDigest(text), answers, formalization: null };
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
