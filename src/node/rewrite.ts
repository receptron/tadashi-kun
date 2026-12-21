import path from "node:path";
import { visibleText } from "../core/articleList.js";
import { shownArticleLines } from "./articleShow.js";
import { splitArticles } from "../core/articles.js";
import { applyRewrite, rewriteSchema, type Rewrite } from "../core/rewrite.js";
import {
  checkedFormalization,
  resumeAdvice,
  rewriteFiles,
  unchangedExitCode,
  type RewriteFiles,
} from "../core/rewritePlan.js";
import {
  buildRewritePrompt,
  changeLines,
  changeTable,
  comparisonLines,
  skippedLines,
  checkCounts,
  type CheckCounts,
} from "../core/rewriteReport.js";
import { sentences } from "../core/sentences.js";
import { analyze } from "../core/solve.js";
import { emptyState, type State } from "../core/state.js";
import type { GenerateJson } from "./llm.js";
import type { Io } from "./pipeline.js";

export type RewriteDeps = {
  io: Io;
  generate: GenerateJson;
  yes: boolean;
  existing: (files: string[]) => Promise<string[]>;
  writeNew: (file: string, text: string) => Promise<void>;
  unreadable: (text: string) => string | null;
  check: (file: string) => Promise<number>;
  countsAfter: (stateFile: string, text: string) => Promise<CheckCounts | null>;
};

export type RewriteSource = { file: string; text: string };

const INVALID_FORMULA =
  "保存した論理式に問題があるので、書き直し案を作れません。同じ文章のファイルを指定して formalize を実行し、論理式を作り直してください";
const NOTHING_TO_CHANGE = "直すところは見つかりませんでした。書き直し案は作っていません。";
const NOTHING_USABLE = "使える直しがなかったので、書き直し案は作っていません。";
const SENT_TOO =
  "書き直し案を作るために、この条文と、質問への答え、見つかった矛盾を言語モデルに送ります。";
// Stopping before the rewrite was checked has verified nothing, so it must not report 0.
export const CANCELLED_REWRITE_EXIT_CODE = 2;

const outputNames = (files: string[]): string => files.map(visibleText).join("、");

// Earlier outputs may hold the user's own edits; rewrite only ever creates names that are free.
const refuseExisting = (existing: string[]): void => {
  if (existing.length > 0)
    throw new Error(
      `前に作ったファイルがあるので止めました（${outputNames(existing)}）。手で直したものは名前を変え、要らないものは別の場所に移してから、もう一度実行してください`,
    );
};

const proposeRewrite = async (source: RewriteSource, state: State, deps: RewriteDeps) => {
  const formalization = checkedFormalization(state);
  if (formalization === null) throw new Error(INVALID_FORMULA);
  const analysis = analyze(formalization);
  const articles = splitArticles(source.text);
  shownArticleLines(articles, !deps.yes).forEach((line) => deps.io.print(line));
  deps.io.print(SENT_TOO);
  const prompt = buildRewritePrompt(articles, state.answers, formalization, analysis);
  const reply = await deps.generate(rewriteSchema, prompt);
  const counts = checkCounts(state.answers, formalization, analysis);
  return { rewrite: applyRewrite(source.text, reply.changes), counts };
};

const report = (rewrite: Rewrite, files: RewriteFiles, io: Io): void => {
  io.print("");
  io.print(`変更点（${rewrite.changes.length} か所）:`);
  changeLines(rewrite.changes).forEach((line) => io.print(line));
  io.print("");
  io.print(`書き直し案を保存しました: ${visibleText(files.rewrite)}`);
  io.print(`変更点の表を保存しました: ${visibleText(files.changes)}`);
  io.print("続けて、書き直し案を調べます。");
};

const withFinalNewline = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);

// A fresh answers file makes the re-check start from questions, whatever appears meanwhile.
const freshState = (rewrite: string): string =>
  `${JSON.stringify(emptyState(path.basename(rewrite)), null, 2)}\n`;

const writeAll = async (outputs: [string, string][], deps: RewriteDeps): Promise<void> => {
  const saved: string[] = [];
  try {
    await outputs.reduce(async (previous, [file, text]) => {
      await previous;
      await deps.writeNew(file, text);
      saved.push(file);
    }, Promise.resolve());
  } catch (error) {
    if (saved.length > 0) deps.io.print(`途中まで保存しました: ${outputNames(saved)}`);
    throw error;
  }
};

const save = async (
  source: RewriteSource,
  rewrite: Rewrite,
  files: RewriteFiles,
  deps: RewriteDeps,
) => {
  const text = withFinalNewline(rewrite.text);
  const problem = deps.unreadable(text);
  if (problem !== null) throw new Error(`${problem}。書き直し案は保存していません`);
  const sourceName = path.basename(source.file);
  const table = changeTable(sourceName, path.basename(files.rewrite), rewrite.changes);
  await writeAll(
    [
      [files.rewrite, text],
      [files.changes, table],
      [files.rewriteState, freshState(files.rewrite)],
    ],
    deps,
  );
  return text;
};

const noChanges = (rewrite: Rewrite, counts: CheckCounts, io: Io): number => {
  io.print(rewrite.skipped.length > 0 ? NOTHING_USABLE : NOTHING_TO_CHANGE);
  return unchangedExitCode(rewrite.skipped.length, counts.conflicts ?? 0);
};

const checkDraft = async (draft: string, deps: RewriteDeps): Promise<number> => {
  try {
    return await deps.check(draft);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(sentences(reason, resumeAdvice(draft)), { cause: error });
  }
};

export const rewriteStep = async (
  source: RewriteSource,
  state: State,
  deps: RewriteDeps,
): Promise<number> => {
  const files = rewriteFiles(source.file);
  refuseExisting(await deps.existing([files.rewrite, files.changes, files.rewriteState]));
  const { rewrite, counts } = await proposeRewrite(source, state, deps);
  skippedLines(rewrite.skipped).forEach((line) => deps.io.print(line));
  if (rewrite.changes.length === 0) return noChanges(rewrite, counts, deps.io);
  const text = await save(source, rewrite, files, deps);
  report(rewrite, files, deps.io);
  const exitCode = await checkDraft(files.rewrite, deps);
  const after = await deps.countsAfter(files.rewriteState, text);
  comparisonLines(counts, after).forEach((line) => deps.io.print(line));
  return exitCode;
};
