import { spawn } from "node:child_process";
import type { CommandFailure } from "../core/commandFailure.js";

export type CommandRun = {
  command: string;
  args: string[];
  input: string;
  shell: boolean;
  timeout_ms: number;
  cwd?: string;
  env?: Record<string, string | undefined>;
};

export type CommandOutcome = { ok: true; stdout: string } | { ok: false; failure: CommandFailure };

// A command that ignores the stop request is killed after this, and given up on after twice this:
// a process it started can keep the pipes open, and then "close" never comes.
const KILL_GRACE_MS = 5 * 1000;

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

export const runCommand = (run: CommandRun): Promise<CommandOutcome> =>
  new Promise((resolve) => {
    const signal = AbortSignal.timeout(run.timeout_ms);
    const child = spawn(run.command, run.args, {
      cwd: run.cwd,
      env: run.env,
      shell: run.shell,
      signal,
    });
    const timedOut: CommandOutcome = {
      ok: false,
      failure: { kind: "timed-out", timeout_ms: run.timeout_ms },
    };
    // If this process ends first (a signal, Ctrl+C, any exit), the command must not run on alone.
    // Nothing can be waited for while exiting, so it is not asked but killed.
    const stopChild = (): void => {
      child.kill("SIGKILL");
    };
    process.on("exit", stopChild);
    // Our ends of the pipes would otherwise keep this process from exiting.
    const letGo = (): void => {
      process.off("exit", stopChild);
      [child.stdin, child.stdout, child.stderr].forEach((stream) => stream.destroy());
      resolve(timedOut);
    };
    const stopTimers = afterTimeout(signal, () => child.kill("SIGKILL"), letGo);
    const forget = (): void => {
      stopTimers();
      process.off("exit", stopChild);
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
      forget();
      if (signal.aborted) resolve(timedOut);
      else if (code === 0) resolve({ ok: true, stdout: stdout.join("") });
      else resolve({ ok: false, failure: { kind: "exit", code, stderr: stderr.join("") } });
    });
    child.stdin.end(run.input);
  });
