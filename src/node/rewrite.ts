import path from "node:path";
import { articleListLines, visibleText } from "../core/articleList.js";
import { splitArticles } from "../core/articles.js";
import { applyRewrite, rewriteSchema, type Rewrite } from "../core/rewrite.js";
import {
  checkedFormalization,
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
  type CheckCounts,
} from "../core/rewriteReport.js";
import { analyze } from "../core/solve.js";
import type { State } from "../core/state.js";
import type { GenerateJson } from "./llm.js";
import type { Io } from "./pipeline.js";

export type RewriteDeps = {
  io: Io;
  generate: GenerateJson;
  yes: boolean;
  existing: (files: string[]) => Promise<string[]>;
  writeNew: (file: string, text: string) => Promise<void>;
  replace: (file: string, text: string) => Promise<void>;
  discard: (file: string) => Promise<void>;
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
const KEPT = "やめました。前に作ったファイルはそのままです。言語モデルには何も送っていません。";
// Stopping before the rewrite was checked has verified nothing, so it must not report 0.
export const CANCELLED_REWRITE_EXIT_CODE = 2;

const outputNames = (files: string[]): string => files.map(visibleText).join("、");

// Outputs the user may have edited are not replaced without asking, and --yes never replaces them.
const mayReplace = async (existing: string[], deps: RewriteDeps): Promise<boolean> => {
  if (existing.length === 0) return true;
  if (deps.yes)
    throw new Error(
      `前に作ったファイルを上書きしないよう止めました（${outputNames(existing)}）。上書きするなら --yes を外して実行してください`,
    );
  return deps.io.confirm(
    `前に作ったファイル（${outputNames(existing)}）を上書きしますか？書き直し案を調べた答えがあれば、それも捨てて質問からやり直します。`,
  );
};

const proposeRewrite = async (source: RewriteSource, state: State, deps: RewriteDeps) => {
  const formalization = checkedFormalization(state);
  if (formalization === null) throw new Error(INVALID_FORMULA);
  const analysis = analyze(formalization);
  const articles = splitArticles(source.text);
  articleListLines(articles, !deps.yes).forEach((line) => deps.io.print(line));
  deps.io.print(SENT_TOO);
  const prompt = buildRewritePrompt(articles, state.answers, formalization, analysis);
  const reply = await deps.generate(rewriteSchema, prompt);
  const counts: CheckCounts = {
    questions: state.answers.length,
    conflicts: analysis.conflicts.length,
  };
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

type Outputs = { files: RewriteFiles; existing: string[] };

const writeOutput = (file: string, text: string, outputs: Outputs, deps: RewriteDeps) =>
  outputs.existing.includes(file) ? deps.replace(file, text) : deps.writeNew(file, text);

const withFinalNewline = (text: string): string => (text.endsWith("\n") ? text : `${text}\n`);

// The table is written second, so a failure there is reported with the rewrite already saved.
const save = async (
  source: RewriteSource,
  rewrite: Rewrite,
  outputs: Outputs,
  deps: RewriteDeps,
) => {
  const { files } = outputs;
  const sourceName = path.basename(source.file);
  const table = changeTable(sourceName, path.basename(files.rewrite), rewrite.changes);
  const text = withFinalNewline(rewrite.text);
  await writeOutput(files.rewrite, text, outputs, deps);
  try {
    await writeOutput(files.changes, table, outputs, deps);
  } catch (error) {
    deps.io.print(
      `書き直し案は保存しましたが、変更点の表は保存できませんでした: ${visibleText(files.rewrite)}`,
    );
    throw error;
  }
  if (outputs.existing.includes(files.rewriteState)) await deps.discard(files.rewriteState);
  return text;
};

const noChanges = (rewrite: Rewrite, counts: CheckCounts, io: Io): number => {
  io.print(rewrite.skipped.length > 0 ? NOTHING_USABLE : NOTHING_TO_CHANGE);
  return unchangedExitCode(rewrite.skipped.length, counts.conflicts);
};

export const rewriteStep = async (
  source: RewriteSource,
  state: State,
  deps: RewriteDeps,
): Promise<number> => {
  const files = rewriteFiles(source.file);
  const existing = await deps.existing([files.rewrite, files.changes, files.rewriteState]);
  if (!(await mayReplace(existing, deps))) {
    deps.io.print(KEPT);
    return CANCELLED_REWRITE_EXIT_CODE;
  }
  const { rewrite, counts } = await proposeRewrite(source, state, deps);
  skippedLines(rewrite.skipped).forEach((line) => deps.io.print(line));
  if (rewrite.changes.length === 0) return noChanges(rewrite, counts, deps.io);
  const text = await save(source, rewrite, { files, existing }, deps);
  report(rewrite, files, deps.io);
  const exitCode = await deps.check(files.rewrite);
  const after = await deps.countsAfter(files.rewriteState, text);
  comparisonLines(counts, after).forEach((line) => deps.io.print(line));
  return exitCode;
};
