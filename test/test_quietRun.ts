import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { findLean, probeLean } from "../src/node/lean.js";
import { isClaudeAvailable } from "../src/node/llm.js";
import { runQuietly } from "../src/node/quietRun.js";

const SHORT_MS = 200;
const SLOW_MS = 2000;
// A child that ignores the polite termination signal and later exits 0.
const STUBBORN = `process.on("SIGTERM", () => {}); setTimeout(() => process.exit(0), ${SLOW_MS});`;

const withFolder = (use: (dir: string) => void): void => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-quiet-"));
  try {
    use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// A shebang script that ignores SIGTERM, waits, then prints a Lean 4 version and exits 0.
const slowCommand = (dir: string, name: string): string => {
  const file = path.join(dir, name);
  writeFileSync(file, "#!/bin/sh\ntrap '' TERM\n/bin/sleep 2\necho \"Lean (version 4.37.0)\"\n");
  chmodSync(file, 0o755);
  return file;
};

const withEnv = (change: Record<string, string>, use: () => void): void => {
  const before = Object.fromEntries(Object.keys(change).map((name) => [name, process.env[name]]));
  Object.assign(process.env, change);
  try {
    use();
  } finally {
    Object.entries(before).forEach(([name, value]) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    });
  }
};

describe("runQuietly", () => {
  it("fails a command that outlasts its time, even if it later exits 0", () => {
    const start = Date.now();
    const run = runQuietly(process.execPath, ["-e", STUBBORN], {
      shell: false,
      timeout_ms: SHORT_MS,
      keepOutput: false,
    });
    assert.equal(run.ok, false);
    assert.ok(Date.now() - start < SLOW_MS, "the child was not stopped at the limit");
  });

  it("succeeds on a quick exit 0 and keeps what it printed", () => {
    const run = runQuietly(process.execPath, ["-e", "console.log('hi')"], {
      shell: false,
      timeout_ms: SLOW_MS,
      keepOutput: true,
    });
    assert.deepEqual(run, { ok: true, stdout: "hi\n" });
  });
});

describe("runQuietly on output it does not keep", () => {
  it("succeeds however much the command prints", () => {
    const chatty = "process.stdout.write('x'.repeat(4e6)); process.stderr.write('y'.repeat(4e6));";
    const run = runQuietly(process.execPath, ["-e", chatty], {
      shell: false,
      timeout_ms: SLOW_MS * 5,
      keepOutput: false,
    });
    assert.deepEqual(run, { ok: true, stdout: "" });
  });
});

describe(
  "version probes on a slow command",
  { skip: process.platform === "win32" ? "the fakes are shebang scripts" : false },
  () => {
    it("treats a Lean that answers too late as not running", () =>
      withFolder((dir) => {
        assert.deepEqual(probeLean(slowCommand(dir, "lean"), SHORT_MS), {
          runs: false,
          answer: null,
        });
      }));

    it("treats a claude command that answers too late as absent", () =>
      withFolder((dir) => {
        slowCommand(dir, "claude");
        withEnv({ PATH: dir }, () => assert.equal(isClaudeAvailable(SHORT_MS), false));
      }));

    it("finds a Lean on PATH that answers, however much it prints", () =>
      withFolder((dir) => {
        const lean = path.join(dir, "lean");
        const flood = "/usr/bin/head -c 4000000 /dev/zero | /usr/bin/tr '\\0' x";
        writeFileSync(lean, `#!/bin/sh\necho "Lean (version 4.37.0)"\n${flood}\n${flood} >&2\n`);
        chmodSync(lean, 0o755);
        withEnv({ PATH: dir, HOME: dir }, () => assert.equal(findLean(undefined, {}), "lean"));
        assert.equal(probeLean(lean).answer?.startsWith("Lean (version 4.37.0)"), true);
      }));

    it("keeps an empty answer from a Lean that ran, apart from one that did not run", () =>
      withFolder((dir) => {
        const lean = path.join(dir, "lean");
        writeFileSync(lean, "#!/bin/sh\nexit 0\n");
        chmodSync(lean, 0o755);
        assert.deepEqual(probeLean(lean), { runs: true, answer: "" });
      }));

    it("finds no Lean when the one on PATH fails", () =>
      withFolder((dir) => {
        const lean = path.join(dir, "lean");
        writeFileSync(lean, "#!/bin/sh\nexit 1\n");
        chmodSync(lean, 0o755);
        withEnv({ PATH: dir, HOME: dir }, () => assert.equal(findLean(undefined, {}), null));
      }));
  },
);
