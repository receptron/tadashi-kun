import { lstat, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { visibleText } from "../core/articleList.js";
import { checkedFormalization } from "../core/rewritePlan.js";
import type { CheckCounts } from "../core/rewriteReport.js";
import { analyze } from "../core/solve.js";
import { compareSource } from "../core/sourceChange.js";
import { stateSchema, type State } from "../core/state.js";

const codeOf = (error: unknown): unknown =>
  error instanceof Error && "code" in error ? error.code : undefined;

// A link or a second name would carry the write to another file, maybe the document itself.
const presentOutput = async (file: string): Promise<boolean> => {
  try {
    const info = await lstat(file);
    if (info.isFile() && info.nlink === 1) return true;
    throw new Error(
      `書き直し案を保存する場所に、リンクか、ふつうのファイルではないものがあるので止めました（${visibleText(file)}）。別の場所に移してから実行してください`,
    );
  } catch (error) {
    if (codeOf(error) === "ENOENT") return false;
    throw error;
  }
};

export const existingOutputs = async (files: string[]): Promise<string[]> => {
  const present = await Promise.all(files.map(presentOutput));
  return files.filter((_, index) => present[index]);
};

// "wx" refuses a file that appeared after it was looked for, so nothing unasked is replaced.
export const writeNewFile = (file: string, text: string): Promise<void> =>
  writeFile(file, text, { flag: "wx" });

export const discardFile = (file: string): Promise<void> => rm(file, { force: true });

const identity = async (file: string): Promise<string | null> => {
  try {
    const info = await stat(file);
    return `${info.dev}:${info.ino}`;
  } catch {
    return null;
  }
};

const sameFile = async (first: string, second: string): Promise<boolean> => {
  if (path.resolve(first) === path.resolve(second)) return true;
  const [one, other] = await Promise.all([identity(first), identity(second)]);
  return one !== null && one === other;
};

export const refuseLeanOutOver = async (leanOut: string | undefined, files: string[]) => {
  if (leanOut === undefined) return;
  const hits = await Promise.all(files.map((file) => sameFile(leanOut, file)));
  const hit = files.find((_, index) => hits[index]);
  if (hit !== undefined)
    throw new Error(
      `--lean-out に、文章か書き直し案のファイルと同じもの（${visibleText(hit)}）が指定されているので止めました。別の名前にしてください`,
    );
};

const parsedState = (raw: string): State | null => {
  try {
    const parsed = stateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
};

// Only a finished check of exactly this rewrite counts; anything else is reported as not compared.
export const countsAfter = async (stateFile: string, text: string): Promise<CheckCounts | null> => {
  const raw = await readFile(stateFile, "utf8").catch(() => null);
  const state = raw === null ? null : parsedState(raw);
  if (state === null || state.progress !== undefined || state.formalizing !== undefined)
    return null;
  if (compareSource(state.sourceDigest, text, null) !== "unchanged") return null;
  const formalization = checkedFormalization(state);
  if (formalization === null) return null;
  return { questions: state.answers.length, conflicts: analyze(formalization).conflicts.length };
};
