import { spawnSync } from "node:child_process";

// Well above any version text; past it spawnSync fails the run rather than truncating it.
const KEPT_OUTPUT_MAX_BYTES = 64 * 1024 * 1024;

export type QuietRun = { ok: boolean; stdout: string };

// spawnSync reports a timeout as an error beside the exit status, so a child that ignores the
// termination signal and later exits 0 would otherwise read as success; SIGKILL cannot be ignored.
export const runQuietly = (
  command: string,
  args: string[],
  options: { shell: boolean; timeout_ms: number; keepOutput: boolean },
): QuietRun => {
  const run = spawnSync(command, args, {
    shell: options.shell,
    encoding: "utf8",
    // Output not kept is not buffered, so a chatty command cannot fail on the buffer limit.
    stdio: ["ignore", options.keepOutput ? "pipe" : "ignore", "ignore"],
    maxBuffer: KEPT_OUTPUT_MAX_BYTES,
    timeout: options.timeout_ms,
    killSignal: "SIGKILL",
  });
  return { ok: run.error === undefined && run.status === 0, stdout: run.stdout ?? "" };
};
