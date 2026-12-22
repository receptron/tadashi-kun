import { spawnSync } from "node:child_process";
import { descendantsOf, parseProcessTable } from "../core/processTree.js";

const HELPER_TIMEOUT_MS = 5 * 1000;
const IS_WINDOWS = process.platform === "win32";

const signalQuietly = (pid: number, signal: NodeJS.Signals): void => {
  try {
    process.kill(pid, signal);
  } catch {
    // Already gone, or not ours to stop.
  }
};

// The root and every process below it, read synchronously so it also works while exiting. Read it
// before stopping anything: once the root goes, its children move to another parent.
const processTree = (root: number): number[] => {
  const listing = spawnSync("ps", ["-A", "-o", "pid=,ppid="], {
    encoding: "utf8",
    timeout: HELPER_TIMEOUT_MS,
  });
  const below = listing.status === 0 ? descendantsOf(root, parseProcessTable(listing.stdout)) : [];
  return [root, ...below];
};

const killTreeWindows = (root: number): void => {
  spawnSync("taskkill", ["/T", "/F", "/PID", String(root)], {
    stdio: "ignore",
    timeout: HELPER_TIMEOUT_MS,
    windowsHide: true,
  });
  signalQuietly(root, "SIGKILL");
};

// Asks the command and everything it started to stop, and returns who was asked, so a later kill
// still reaches a process whose parent has already gone. Windows has no polite stop for these.
export const terminateProcessTree = (root: number): number[] => {
  if (IS_WINDOWS) {
    killTreeWindows(root);
    return [root];
  }
  const tree = processTree(root);
  tree.forEach((pid) => signalQuietly(pid, "SIGTERM"));
  return tree;
};

export const killProcesses = (pids: number[]): void => {
  new Set(pids).forEach((pid) => signalQuietly(pid, "SIGKILL"));
};

export const killProcessTree = (root: number, alreadyAsked: number[] = []): void => {
  if (IS_WINDOWS) killTreeWindows(root);
  else killProcesses([...processTree(root), ...alreadyAsked]);
};
