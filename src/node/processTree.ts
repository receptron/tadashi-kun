import { existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { descendantsOf, parseProcessTable } from "../core/processTree.js";
import { treeStopper, type StopSignal, type TreeStopper } from "../core/treeStopper.js";

const HELPER_TIMEOUT_MS = 5 * 1000;
// Absolute paths: a bare name could find a program of that name in the current folder first.
const PS_PATHS = ["/bin/ps", "/usr/bin/ps"];
const windowsTaskkill = (): string =>
  path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");

const signalQuietly = (pid: number, signal: StopSignal): void => {
  try {
    process.kill(pid, signal);
  } catch {
    // Already gone, or not ours to stop.
  }
};

// Read synchronously, so it also works while this process is exiting. Without ps, nothing below
// the root can be found and only the root is stopped.
const listBelow = (root: number): number[] => {
  const ps = PS_PATHS.find((candidate) => existsSync(candidate));
  if (ps === undefined) return [];
  const listing = spawnSync(ps, ["-A", "-o", "pid=,ppid="], {
    encoding: "utf8",
    timeout: HELPER_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  return listing.status === 0 ? descendantsOf(root, parseProcessTable(listing.stdout)) : [];
};

const killTreeWindows = (root: number): void => {
  spawnSync(windowsTaskkill(), ["/T", "/F", "/PID", String(root)], {
    stdio: "ignore",
    timeout: HELPER_TIMEOUT_MS,
    windowsHide: true,
  });
  signalQuietly(root, "SIGKILL");
};

export const processTreeStopper = (root: number): TreeStopper =>
  treeStopper(root, {
    listBelow,
    signal: signalQuietly,
    killTree: process.platform === "win32" ? killTreeWindows : null,
  });
