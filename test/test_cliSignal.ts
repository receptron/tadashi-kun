import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { childEnv, cli } from "./cliRun.js";

const LONG_MS = 60 * 1000;
const POLL_MS = 50;
const WAIT_LIMIT_MS = 20 * 1000;
const TERMINATED_EXIT_CODE = 143;
const example = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "examples",
  "出張規程.txt",
);

// A codex that, asked to answer, records its pid and then never does.
const hangingCodex = (dir: string, startedFile: string): string => {
  const bin = path.join(dir, "bin");
  mkdirSync(bin, { recursive: true });
  const script = [
    "#!/usr/bin/env node",
    // The CLI also runs codex once to see that it is there; only the answering run hangs.
    'if (process.argv[2] !== "exec") process.exit(0);',
    `process.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(startedFile)}, String(process.pid));`,
    `setTimeout(() => {}, ${LONG_MS});`,
  ].join("\n");
  writeFileSync(path.join(bin, "codex"), script, { mode: 0o755 });
  return bin;
};

const waitFor = async (file: string, waited_ms = 0): Promise<void> => {
  if (existsSync(file)) return;
  if (waited_ms > WAIT_LIMIT_MS) throw new Error(`${file} never appeared`);
  await sleep(POLL_MS);
  await waitFor(file, waited_ms + POLL_MS);
};

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// The codex the CLI started must stop with it, not run on alone.
const waitUntilGone = async (pid: number, waited_ms = 0): Promise<void> => {
  if (!isAlive(pid)) return;
  if (waited_ms > WAIT_LIMIT_MS) assert.fail(`codex (pid ${pid}) is still running`);
  await sleep(POLL_MS);
  await waitUntilGone(pid, waited_ms + POLL_MS);
};

const killRecorded = (pidFile: string): void => {
  try {
    process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL");
  } catch {
    // Already gone, or never started.
  }
};

const SKIP = {
  skip: process.platform === "win32" ? "a fake codex needs a shebang and POSIX signals" : false,
};

describe("the CLI, stopped by a signal while Codex is answering", SKIP, () => {
  it(
    "exits with the signal's code and leaves no work folder behind",
    { timeout: WAIT_LIMIT_MS * 2 },
    async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-signal-"));
      const tmp = path.join(dir, "tmp");
      const started = path.join(dir, "started");
      mkdirSync(tmp);
      copyFileSync(example, path.join(dir, "規程.txt"));
      try {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", cli, "check", path.join(dir, "規程.txt"), "--llm", "codex", "--yes"],
          {
            env: {
              ...childEnv,
              TMPDIR: tmp,
              PATH: `${hangingCodex(dir, started)}${path.delimiter}${childEnv.PATH ?? ""}`,
            },
            stdio: "ignore",
          },
        );
        const exited = new Promise<number | null>((resolve) =>
          child.on("exit", (code) => resolve(code)),
        );
        await waitFor(started);
        assert.equal(
          readdirSync(tmp).filter((name) => name.startsWith("tadashi-codex-")).length,
          1,
        );
        child.kill("SIGTERM");
        assert.equal(await exited, TERMINATED_EXIT_CODE);
        assert.deepEqual(
          readdirSync(tmp).filter((name) => name.startsWith("tadashi-codex-")),
          [],
        );
        await waitUntilGone(Number(readFileSync(started, "utf8")));
      } finally {
        killRecorded(started);
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
