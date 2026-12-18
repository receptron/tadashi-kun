import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { LeanRun } from "../core/leanOutput.js";
import { sentences } from "../core/sentences.js";
import { runQuietly } from "./quietRun.js";

export const LEAN_FILE_ADVICE =
  "一時ファイルを置く場所に書き込めるか、--lean-out を付けたときはその場所に書き込めるかを確かめてください（--no-lean を付けると、Lean での確認を省いて進めます）";
const LEAN_TIMEOUT_MS = 5 * 60 * 1000;
const IS_WINDOWS = process.platform === "win32";

const elanLean = (): string =>
  path.join(os.homedir(), ".elan", "bin", IS_WINDOWS ? "lean.exe" : "lean");

// A command that does not answer --version in this time is treated as not working.
const VERSION_TIMEOUT_MS = 30 * 1000;

// answer: what `--version` printed (possibly nothing), or null when it did not finish with 0.
type LeanProbe = { runs: boolean; answer: string | null };

// Whether `<lean> --version` succeeds in time, and what it prints.
export const probeLean = (leanPath: string, timeout_ms = VERSION_TIMEOUT_MS): LeanProbe => {
  const run = runQuietly(leanPath, ["--version"], {
    shell: IS_WINDOWS && leanPath === "lean",
    timeout_ms,
    keepOutput: true,
  });
  if (!run.ok) return { runs: false, answer: null };
  return { runs: true, answer: run.stdout.trim() };
};

const configuredLean = (
  explicit: string | undefined,
  env: Record<string, string | undefined>,
): string | null => {
  if (explicit) return explicit;
  if (env.TADASHI_LEAN) return env.TADASHI_LEAN;
  return existsSync(elanLean()) ? elanLean() : null;
};

export const findLean = (
  explicit: string | undefined,
  env: Record<string, string | undefined>,
): string | null => configuredLean(explicit, env) ?? (probeLean("lean").runs ? "lean" : null);

// Where Lean is and what it says it is, asking each candidate for its version only once.
export const locateLean = (
  explicit: string | undefined,
  env: Record<string, string | undefined>,
): { path: string; answer: string | null } | null => {
  const configured = configuredLean(explicit, env);
  if (configured !== null) return { path: configured, answer: probeLean(configured).answer };
  const probe = probeLean("lean");
  return probe.runs ? { path: "lean", answer: probe.answer } : null;
};

const spawnLean = (leanPath: string, file: string): Promise<LeanRun> =>
  new Promise((resolve, reject) => {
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
      // Lean that never started (missing, not runnable) is a launch failure, not a check result.
      if (!timedOut && "code" in error && error.code !== undefined) return reject(error);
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

const preparationError = (place: string, error: unknown): Error =>
  new Error(
    sentences(
      `Lean の検査用ファイルを用意できませんでした（${place}）: ${error instanceof Error ? error.message : String(error)}`,
      LEAN_FILE_ADVICE,
    ),
    { cause: error },
  );

const checkDirectory = async (): Promise<string> => {
  const prefix = path.join(os.tmpdir(), "tadashi-kun-");
  try {
    return await mkdtemp(prefix);
  } catch (error) {
    throw preparationError(prefix, error);
  }
};

const writeCheck = async (place: string, source: string): Promise<void> => {
  try {
    await writeFile(place, source, "utf8");
  } catch (error) {
    throw preparationError(place, error);
  }
};

const LAUNCH_ADVICE =
  "表示された Lean が実行できるかを確かめてください（Lean の場所は --lean か TADASHI_LEAN で指定できます。--no-lean を付けると、Lean での確認を省いて進めます）";

// A spawn that fails at once throws instead of reporting through the child, so it is caught here.
const launchLean = async (leanPath: string, file: string): Promise<LeanRun> => {
  try {
    return await spawnLean(leanPath, file);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      sentences(`Lean を起動できませんでした（${leanPath}）: ${reason}`, LAUNCH_ADVICE),
      {
        cause: error,
      },
    );
  }
};

export const runLean = async (
  leanPath: string,
  source: string,
  keepAt: string | undefined,
): Promise<LeanRun> => {
  const directory = await checkDirectory();
  const file = path.join(directory, "Check.lean");
  try {
    await writeCheck(file, source);
    if (keepAt) await writeCheck(keepAt, source);
    return await launchLean(leanPath, file);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};
