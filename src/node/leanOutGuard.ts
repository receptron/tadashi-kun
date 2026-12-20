import { realpath, stat } from "node:fs/promises";
import path from "node:path";

export const LEAN_OUT_CLASH =
  "--lean-out に、文章のファイルや答えのファイルと同じ場所は指定できません（Lean で確かめる前に上書きされるため）。別の名前を指定してください";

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
