import { existsSync, readFileSync } from "node:fs";

// A pid file is written by the process it names, so it may exist and still be empty or partial.
// Only a positive whole number is a process: 0 or a negative number would signal a whole group.
export const recordedPid = (pidFile: string): number | null => {
  if (!existsSync(pidFile)) return null;
  const pid = Number(readFileSync(pidFile, "utf8").trim());
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
};

export const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const killRecorded = (pidFile: string): void => {
  const pid = recordedPid(pidFile);
  if (pid === null) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Already gone.
  }
};
