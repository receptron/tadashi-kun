import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { LeanRun } from "../core/leanOutput.js";
import { findLean, runLean } from "./lean.js";

export const LEAN_OUT_CLASH =
  "--lean-out に、文章のファイル・答えのファイル・例のファイルと同じ場所は指定できません（Lean で確かめる前に上書きされるため）。別の名前を指定してください";

// A path and, when the file exists, the file itself: hard links share one file under two paths.
const identityOf = async (file: string): Promise<string[]> => {
  const resolved = await realpath(file).catch(() => path.resolve(file));
  const found = await stat(file).catch(() => null);
  return found === null ? [resolved] : [resolved, `${found.dev}:${found.ino}`];
};

// The Lean file is written before Lean runs, so it must never land on a file the run reads or keeps.
export const refuseLeanOutClash = async (
  leanOut: string | undefined,
  guarded: readonly string[],
): Promise<void> => {
  if (leanOut === undefined) return;
  const [target = [], ...kept] = await Promise.all(
    [leanOut, ...guarded.filter((file) => file !== "")].map(identityOf),
  );
  if (kept.flat().some((identity) => target.includes(identity))) throw new Error(LEAN_OUT_CLASH);
};

type LeanChoice = { lean: string | undefined; skip: boolean; out: string | undefined };

// The output is checked again just before it is written: a link made before may point at a file
// that only this run created.
export const createLeanRunner = (
  choice: LeanChoice,
  print: (line: string) => void,
  guarded: readonly string[],
): ((source: string) => Promise<LeanRun>) | null => {
  if (choice.skip) return null;
  const leanPath = findLean(choice.lean, process.env);
  if (leanPath === null) {
    print(
      "Lean が見つからないので、Lean での確認を省きます（入れ方: https://lean-lang.org/install/ 、または --lean で場所を指定）",
    );
    return null;
  }
  return async (source) => {
    await refuseLeanOutClash(choice.out, guarded);
    return runLean(leanPath, source, choice.out);
  };
};
