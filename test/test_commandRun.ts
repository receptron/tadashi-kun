import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { commandFailureText } from "../src/core/commandFailure.js";
import { runCommand, type CommandRun } from "../src/node/commandRun.js";

const SHORT_MS = 300;
const LONG_MS = 60 * 1000;
const GIVE_UP_LIMIT_MS = 20 * 1000;
// Larger than a pipe buffer, so writing it fails when nobody reads.
const LARGE_INPUT = "a".repeat(4 * 1024 * 1024);

const node = (script: string, change: Partial<CommandRun> = {}): Promise<unknown> =>
  runCommand({
    command: process.execPath,
    args: ["-e", script],
    input: "",
    shell: false,
    timeout_ms: LONG_MS,
    ...change,
  });

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("runCommand", () => {
  it("returns what the command printed, after giving it the input", async () => {
    const script =
      'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>process.stdout.write(t.toUpperCase()))';
    assert.deepEqual(await node(script, { input: "abc" }), { ok: true, stdout: "ABC" });
  });

  it("reports the exit code and what the command said", async () => {
    assert.deepEqual(await node('process.stderr.write("nope");process.exit(4)'), {
      ok: false,
      failure: { kind: "exit", code: 4, stderr: "nope" },
    });
  });

  it("reports a command that could not start", async () => {
    const outcome = await runCommand({
      command: path.join(os.tmpdir(), "tadashi-no-such-command"),
      args: [],
      input: "",
      shell: false,
      timeout_ms: LONG_MS,
    });
    assert.deepEqual(Object.keys(outcome), ["ok", "failure"]);
    assert.match(JSON.stringify(outcome), /"kind":"not-started","detail":".*ENOENT/);
  });

  it("reports the exit, not a broken pipe, when the command does not read its input", async () => {
    assert.deepEqual(await node("process.exit(5)", { input: LARGE_INPUT }), {
      ok: false,
      failure: { kind: "exit", code: 5, stderr: "" },
    });
  });

  it("stops a command that takes too long, and settles only once it has gone", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-run-"));
    try {
      const pidFile = path.join(dir, "pid");
      const script = `require("fs").writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setTimeout(()=>{},${LONG_MS})`;
      const outcome = await node(script, { timeout_ms: SHORT_MS });
      assert.deepEqual(outcome, {
        ok: false,
        failure: { kind: "timed-out", timeout_ms: SHORT_MS },
      });
      assert.equal(isAlive(Number(readFileSync(pidFile, "utf8"))), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("runCommand, when a process it started outlives it", () => {
  // Well past the runner's own give-up time, well short of the grandchild's life.
  it(
    "still gives up after a timeout, though the pipes never close",
    { timeout: GIVE_UP_LIMIT_MS },
    async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-run-"));
      const pidFile = path.join(dir, "grandchild");
      try {
        const grandchild = `require("child_process").spawn(process.execPath,["-e","setTimeout(()=>{},${LONG_MS})"],{stdio:"inherit"})`;
        const script = `const g=${grandchild};require("fs").writeFileSync(${JSON.stringify(pidFile)},String(g.pid));setTimeout(()=>{},${LONG_MS})`;
        const outcome = await node(script, { timeout_ms: SHORT_MS });
        assert.deepEqual(outcome, {
          ok: false,
          failure: { kind: "timed-out", timeout_ms: SHORT_MS },
        });
      } finally {
        try {
          process.kill(Number(readFileSync(pidFile, "utf8")), "SIGKILL");
        } catch {
          // Already gone, or never started.
        }
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});

describe("commandFailureText", () => {
  it("says what happened, after the command name", () => {
    assert.equal(
      commandFailureText({ kind: "not-started", detail: "spawn x ENOENT" }),
      "を実行できませんでした: spawn x ENOENT",
    );
    assert.equal(
      commandFailureText({ kind: "timed-out", timeout_ms: 10 * 60 * 1000 }),
      "が 10 分たっても終わらなかったので止めました",
    );
    assert.equal(
      commandFailureText({ kind: "exit", code: 2, stderr: " bad \n" }),
      "が終了値 2 で終わりました: bad",
    );
    assert.equal(
      commandFailureText({ kind: "exit", code: null, stderr: "" }),
      "が終了値 null で終わりました",
    );
  });
});
