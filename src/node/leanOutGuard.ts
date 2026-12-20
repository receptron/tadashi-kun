import { realpath } from "node:fs/promises";
import path from "node:path";

export const LEAN_OUT_CLASH =
  "--lean-out に、文章のファイルや答えのファイルと同じ場所は指定できません（Lean で確かめる前に上書きされるため）。別の名前を指定してください";

const resolved = async (file: string): Promise<string> => {
  try {
    return await realpath(file);
  } catch {
    return path.resolve(file);
  }
};

// The Lean file is written before Lean runs, so it must never land on a file the run reads or keeps.
export const refuseLeanOutClash = async (
  leanOut: string | undefined,
  guarded: readonly string[],
): Promise<void> => {
  if (leanOut === undefined) return;
  const [target, ...kept] = await Promise.all(
    [leanOut, ...guarded.filter((file) => file !== "")].map(resolved),
  );
  if (kept.includes(target ?? "")) throw new Error(LEAN_OUT_CLASH);
};
