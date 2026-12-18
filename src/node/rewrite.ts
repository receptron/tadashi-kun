import path from "node:path";
import { splitArticles } from "../core/articles.js";
import { applyRewrite, rewriteSchema, type Rewrite } from "../core/rewrite.js";
import { checkedFormalization, rewriteFiles, type RewriteFiles } from "../core/rewritePlan.js";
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
  exists: (file: string) => Promise<boolean>;
  write: (file: string, text: string) => Promise<void>;
  check: (file: string) => Promise<number>;
  countsAfter: (file: string) => Promise<CheckCounts | null>;
};

export type RewriteSource = { file: string; text: string };

const INVALID_FORMULA =
  "保存した論理式に問題があるので、書き直し案を作れません。先に、同じ文章のファイルを指定して check を実行してください";
const NOTHING_TO_CHANGE = "直すところは見つかりませんでした。書き直し案は作っていません。";
// Stopping before the rewrite was checked has verified nothing, so it must not report 0.
export const CANCELLED_REWRITE_EXIT_CODE = 2;

const proposeRewrite = async (source: RewriteSource, state: State, deps: RewriteDeps) => {
  const formalization = checkedFormalization(state);
  if (formalization === null) throw new Error(INVALID_FORMULA);
  const analysis = analyze(formalization);
  const articles = splitArticles(source.text);
  const prompt = buildRewritePrompt(articles, state.answers, formalization, analysis);
  const reply = await deps.generate(rewriteSchema, prompt);
  const counts: CheckCounts = {
    questions: state.answers.length,
    conflicts: analysis.conflicts.length,
  };
  return { rewrite: applyRewrite(source.text, reply.changes), counts };
};

// A rewrite the user may have edited is not replaced without asking, and --yes never replaces it.
const mayWrite = async (files: RewriteFiles, deps: RewriteDeps): Promise<boolean> => {
  if (!(await deps.exists(files.rewrite))) return true;
  if (deps.yes)
    throw new Error(
      `前に作った書き直し案を上書きしないよう止めました（${files.rewrite}）。上書きするなら --yes を外して実行してください`,
    );
  return deps.io.confirm(`前に作った書き直し案（${files.rewrite}）を上書きしますか？`);
};

const report = (rewrite: Rewrite, files: RewriteFiles, io: Io): void => {
  skippedLines(rewrite.skipped).forEach((line) => io.print(line));
  io.print("");
  io.print(`変更点（${rewrite.changes.length} か所）:`);
  changeLines(rewrite.changes).forEach((line) => io.print(line));
  io.print("");
  io.print(`書き直し案を保存しました: ${files.rewrite}`);
  io.print(`変更点の表を保存しました: ${files.changes}`);
  io.print("続けて、書き直し案を調べます。");
};

const save = async (
  source: RewriteSource,
  rewrite: Rewrite,
  files: RewriteFiles,
  deps: RewriteDeps,
) => {
  const table = changeTable(
    path.basename(source.file),
    path.basename(files.rewrite),
    rewrite.changes,
  );
  await deps.write(files.rewrite, rewrite.text.endsWith("\n") ? rewrite.text : `${rewrite.text}\n`);
  await deps.write(files.changes, table);
};

export const rewriteStep = async (
  source: RewriteSource,
  state: State,
  deps: RewriteDeps,
): Promise<number> => {
  const files = rewriteFiles(source.file);
  const { rewrite, counts } = await proposeRewrite(source, state, deps);
  if (rewrite.changes.length === 0) {
    skippedLines(rewrite.skipped).forEach((line) => deps.io.print(line));
    deps.io.print(NOTHING_TO_CHANGE);
    return 0;
  }
  if (!(await mayWrite(files, deps))) {
    deps.io.print("やめました。前に作った書き直し案はそのままです。");
    return CANCELLED_REWRITE_EXIT_CODE;
  }
  await save(source, rewrite, files, deps);
  report(rewrite, files, deps.io);
  const exitCode = await deps.check(files.rewrite);
  comparisonLines(counts, await deps.countsAfter(files.rewrite)).forEach((line) =>
    deps.io.print(line),
  );
  return exitCode;
};
