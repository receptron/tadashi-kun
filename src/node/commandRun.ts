import { spawn } from "node:child_process";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import path from "node:path";
import type { CommandFailure } from "../core/commandFailure.js";
import type { TreeStopper } from "../core/treeStopper.js";
import { processTreeStopper } from "./processTree.js";
import { programCandidates } from "../core/programCandidates.js";

export type CommandRun = {
  command: string;
  args: string[];
  input: string;
  shell: boolean;
  timeout_ms: number;
  cwd?: string;
};

export type CommandOutcome = { ok: true; stdout: string } | { ok: false; failure: CommandFailure };

// A command that ignores the stop request is killed after this, and given up on after twice this:
// a process it started can keep the pipes open, and then "close" never comes.
export const KILL_GRACE_MS = 5 * 1000;

// Returns what undoes it, so a finished command keeps nothing alive for the rest of the timeout.
export const afterTimeout = (
  signal: AbortSignal,
  kill: () => void,
  giveUp: () => void,
): (() => void) => {
  const timers: NodeJS.Timeout[] = [];
  const onAbort = (): void => {
    timers.push(
      setTimeout(kill, KILL_GRACE_MS).unref(),
      setTimeout(giveUp, 2 * KILL_GRACE_MS).unref(),
    );
  };
  signal.addEventListener("abort", onAbort, { once: true });
  return () => {
    signal.removeEventListener("abort", onAbort);
    timers.forEach((timer) => clearTimeout(timer));
  };
};

const running = new Set<TreeStopper>();

// For a caller about to pass a stop signal to the whole process group: once it arrives, a command
// may end before its children are found, so they are stopped first.
export const stopRunningCommands = (): void => {
  running.forEach((stopper) => stopper.kill());
};

const isExecutableFile = (candidate: string): boolean => {
  try {
    accessSync(candidate, constants.X_OK);
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
};

const absoluteFromHere = (candidate: string): string | null => {
  try {
    return path.join(realpathSync(path.dirname(candidate)), path.basename(candidate));
  } catch {
    return null;
  }
};

// Started in another folder, a command named bare would be searched for from there, and a relative
// PATH entry would find another program than a check from here did. So it is found here, the way
// that search does, and started by where it was found; null when it is not found.
const programFromHere = (run: CommandRun): string | null => {
  const pathValue = process.env.PATH;
  const searchedElsewhere =
    run.cwd !== undefined && process.platform !== "win32" && !run.command.includes("/");
  if (!searchedElsewhere || pathValue === undefined) return run.command;
  const found = programCandidates(run.command, pathValue).find(isExecutableFile);
  return found === undefined ? null : absoluteFromHere(found);
};

const startCommand = (run: CommandRun, command: string): Promise<CommandOutcome> =>
  new Promise((resolve) => {
    const signal = AbortSignal.timeout(run.timeout_ms);
    // Not given the signal: on a timeout the processes the command started are stopped too.
    const child = spawn(command, run.args, { cwd: run.cwd, shell: run.shell });
    const timedOut: CommandOutcome = {
      ok: false,
      failure: { kind: "timed-out", timeout_ms: run.timeout_ms },
    };
    const stopper = child.pid === undefined ? null : processTreeStopper(child.pid);
    if (stopper !== null) running.add(stopper);
    child.on("exit", () => stopper?.rootExited());
    // If this process ends first (a signal, Ctrl+C, any exit), the command must not run on alone.
    // Nothing can be waited for while exiting, so it is not asked but killed.
    const stopChild = (): void => stopper?.kill();
    const askToStop = (): void => stopper?.askToStop();
    process.on("exit", stopChild);
    // Our ends of the pipes would otherwise keep this process from exiting.
    const letGo = (): void => {
      process.off("exit", stopChild);
      if (stopper !== null) running.delete(stopper);
      [child.stdin, child.stdout, child.stderr].forEach((stream) => stream.destroy());
      resolve(timedOut);
    };
    // Armed first, so the deadlines count from the timeout, not from after the process listing.
    const stopTimers = afterTimeout(signal, stopChild, letGo);
    signal.addEventListener("abort", askToStop, { once: true });
    const forget = (): void => {
      stopTimers();
      signal.removeEventListener("abort", askToStop);
      process.off("exit", stopChild);
      if (stopper !== null) running.delete(stopper);
    };
    const stdout: string[] = [];
    const stderr: string[] = [];
    // Decoded as a stream, so a character split between two chunks stays whole.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => stdout.push(chunk));
    child.stderr.on("data", (chunk: string) => stderr.push(chunk));
    // A command that exits without reading its input breaks the pipe; its exit code says why.
    child.stdin.on("error", () => undefined);
    // After a timeout the process may still be running, so only "close" settles a started one.
    child.on("error", (error) => {
      if (child.pid === undefined) {
        forget();
        resolve({ ok: false, failure: { kind: "not-started", detail: error.message } });
      }
    });
    child.on("close", (code) => {
      // The command stopped when asked, but something it started may not have.
      if (signal.aborted) stopChild();
      forget();
      if (signal.aborted) resolve(timedOut);
      else if (code === 0) resolve({ ok: true, stdout: stdout.join("") });
      else resolve({ ok: false, failure: { kind: "exit", code, stderr: stderr.join("") } });
    });
    child.stdin.end(run.input);
  });

export const runCommand = (run: CommandRun): Promise<CommandOutcome> => {
  const command = programFromHere(run);
  if (command === null) {
    const detail = `${run.command} が PATH に見つかりません`;
    return Promise.resolve({ ok: false, failure: { kind: "not-started", detail } });
  }
  return startCommand(run, command);
};
