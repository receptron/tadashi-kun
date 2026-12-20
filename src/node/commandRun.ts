import { spawn } from "node:child_process";
import type { CommandFailure } from "../core/commandFailure.js";

export type CommandRun = {
  command: string;
  args: string[];
  input: string;
  shell: boolean;
  timeout_ms: number;
  cwd?: string;
};

export type CommandOutcome = { ok: true; stdout: string } | { ok: false; failure: CommandFailure };

// A command that ignores the stop request is killed after this.
const KILL_GRACE_MS = 5 * 1000;

const killLater = (signal: AbortSignal, kill: () => void): void => {
  signal.addEventListener("abort", () => setTimeout(kill, KILL_GRACE_MS).unref(), { once: true });
};

export const runCommand = (run: CommandRun): Promise<CommandOutcome> =>
  new Promise((resolve) => {
    const signal = AbortSignal.timeout(run.timeout_ms);
    const child = spawn(run.command, run.args, { cwd: run.cwd, shell: run.shell, signal });
    killLater(signal, () => child.kill("SIGKILL"));
    const stdout: string[] = [];
    const stderr: string[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk.toString("utf8")));
    // A command that exits without reading its input breaks the pipe; its exit code says why.
    child.stdin.on("error", () => undefined);
    // After a timeout the process may still be running, so only "close" settles a started one.
    child.on("error", (error) => {
      if (child.pid === undefined)
        resolve({ ok: false, failure: { kind: "not-started", detail: error.message } });
    });
    child.on("close", (code) => {
      if (signal.aborted)
        resolve({ ok: false, failure: { kind: "timed-out", timeout_ms: run.timeout_ms } });
      else if (code === 0) resolve({ ok: true, stdout: stdout.join("") });
      else resolve({ ok: false, failure: { kind: "exit", code, stderr: stderr.join("") } });
    });
    child.stdin.end(run.input);
  });
