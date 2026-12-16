import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LeanRun } from "../core/leanOutput.js";

const LEAN_TIMEOUT_MS = 5 * 60 * 1000;
const IS_WINDOWS = process.platform === "win32";

const elanLean = (): string =>
  path.join(os.homedir(), ".elan", "bin", IS_WINDOWS ? "lean.exe" : "lean");

const leanOnPath = (): boolean =>
  spawnSync("lean", ["--version"], { shell: IS_WINDOWS, stdio: "ignore" }).status === 0;

export const findLean = (
  explicit: string | undefined,
  env: Record<string, string | undefined>,
): string | null => {
  if (explicit) return explicit;
  if (env.TADASHI_LEAN) return env.TADASHI_LEAN;
  if (existsSync(elanLean())) return elanLean();
  return leanOnPath() ? "lean" : null;
};

const LEAN_VERSION_TIMEOUT_MS = 30 * 1000;

// The first line of `lean --version`, or null when the command does not run.
export const leanVersion = (leanPath: string): string | null => {
  const run = spawnSync(leanPath, ["--version"], {
    shell: IS_WINDOWS && leanPath === "lean",
    encoding: "utf8",
    timeout: LEAN_VERSION_TIMEOUT_MS,
  });
  if (run.status !== 0) return null;
  return run.stdout.split("\n")[0]?.trim() || null;
};

const spawnLean = (leanPath: string, file: string): Promise<LeanRun> =>
  new Promise((resolve) => {
    const child = spawn(leanPath, [file], {
      shell: IS_WINDOWS && leanPath === "lean",
      signal: AbortSignal.timeout(LEAN_TIMEOUT_MS),
    });
    const stdout: string[] = [];
    const stderr: string[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk.toString("utf8")));
    child.on("error", (error) => {
      const timedOut = error.name === "AbortError";
      resolve({
        exitCode: null,
        stdout: stdout.join(""),
        stderr: `${stderr.join("")}\n${error.message}`,
        timedOut,
      });
    });
    child.on("close", (code) =>
      resolve({
        exitCode: code,
        stdout: stdout.join(""),
        stderr: stderr.join(""),
        timedOut: false,
      }),
    );
  });

export const runLean = async (
  leanPath: string,
  source: string,
  keepAt: string | undefined,
): Promise<LeanRun> => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "tadashi-kun-"));
  const file = path.join(directory, "Check.lean");
  try {
    await writeFile(file, source, "utf8");
    if (keepAt) await writeFile(keepAt, source, "utf8");
    return await spawnLean(leanPath, file);
  } catch (error) {
    throw new Error(
      `Lean の検査用ファイルを用意できませんでした（${file}）: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};
