import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { commandFailureText } from "../src/core/commandFailure.js";
import { afterTimeout, runCommand, type CommandRun } from "../src/node/commandRun.js";
import { isAlive, killRecorded, recordedPid } from "./processes.js";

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

describe("runCommand", () => {
  it("returns what the command printed, after giving it the input", async () => {
    const script =
      'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>process.stdout.write(t.toUpperCase()))';
    assert.deepEqual(await node(script, { input: "abc" }), { ok: true, stdout: "ABC" });
  });

  it("keeps a character whole when it arrives in two pieces", async () => {
    const split = (stream: string) =>
      `const b=Buffer.from("規則");process.${stream}.write(b.subarray(0,1));setTimeout(()=>process.${stream}.write(b.subarray(1)),100)`;
    assert.deepEqual(await node(split("stdout")), { ok: true, stdout: "規則" });
    assert.deepEqual(await node(`${split("stderr")};setTimeout(()=>process.exit(3),200)`), {
      ok: false,
      failure: { kind: "exit", code: 3, stderr: "規則" },
    });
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
      assert.equal(isAlive(recordedPid(pidFile) ?? assert.fail("no pid recorded")), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

const GONE_WAIT_MS = 5 * 1000;
const POLL_MS = 50;

// A killed process is reaped by whoever adopted it, which can take a moment.
const waitUntilGone = async (pid: number): Promise<void> => {
  const deadline = Date.now() + GONE_WAIT_MS;
  const poll = async (): Promise<void> => {
    if (!isAlive(pid)) return;
    if (Date.now() > deadline) assert.fail(`process ${pid} still running`);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    await poll();
  };
  await poll();
};

// A child that starts a grandchild holding the same pipes, and records the grandchild's pid.
// One that holds the pipes keeps "close" from coming; one that ignores a stop request and holds
// nothing outlives a child that stops at once.
const HOLDS_PIPES = { body: `setTimeout(()=>{},${LONG_MS})`, stdio: "inherit" };
const IGNORES_STOP = {
  body: `process.on("SIGTERM",()=>{});setTimeout(()=>{},${LONG_MS})`,
  stdio: "ignore",
};

const withGrandchild = async (
  use: (childScript: string, pidFile: string) => Promise<void> | void,
  shape: { body: string; stdio: string } = HOLDS_PIPES,
): Promise<void> => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-run-"));
  const pidFile = path.join(dir, "grandchild");
  const grandchild = `require("child_process").spawn(process.execPath,["-e",${JSON.stringify(shape.body)}],{stdio:"${shape.stdio}"})`;
  const childScript = `require("fs").writeFileSync(${JSON.stringify(pidFile)},String(${grandchild}.pid));setTimeout(()=>{},${LONG_MS})`;
  try {
    await use(childScript, pidFile);
    // Otherwise a child that never started one times out the same way, and the test proves nothing.
    const grandchild = recordedPid(pidFile) ?? assert.fail("no grandchild started");
    await waitUntilGone(grandchild);
  } finally {
    killRecorded(pidFile);
    rmSync(dir, { recursive: true, force: true });
  }
};

const runnerUrl = pathToFileURL(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "node", "commandRun.ts"),
).href;

// Well past the runner's own give-up time, well short of the grandchild's life.
describe("runCommand, when a process it started outlives it", () => {
  it(
    "still gives up after a timeout, though the pipes never close",
    { timeout: GIVE_UP_LIMIT_MS },
    () =>
      withGrandchild(async (childScript) => {
        assert.deepEqual(await node(childScript, { timeout_ms: SHORT_MS }), {
          ok: false,
          failure: { kind: "timed-out", timeout_ms: SHORT_MS },
        });
      }),
  );

  it("lets its own process exit once it gives up", { timeout: GIVE_UP_LIMIT_MS }, () =>
    withGrandchild((childScript) => {
      const script = [
        `import { runCommand } from ${JSON.stringify(runnerUrl)};`,
        `const outcome = await runCommand({ command: process.execPath, args: ["-e", ${JSON.stringify(childScript)}], input: "", shell: false, timeout_ms: ${SHORT_MS} });`,
        "console.log(JSON.stringify(outcome));",
      ].join("\n");
      const result = spawnSync(
        process.execPath,
        ["--import", "tsx", "--input-type=module", "-e", script],
        {
          encoding: "utf8",
          timeout: GIVE_UP_LIMIT_MS,
        },
      );
      assert.equal(result.error, undefined);
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /"kind":"timed-out"/);
    }),
  );
});

const runInOwnProcess = (lines: string[]): ReturnType<typeof spawnSync> =>
  spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", lines.join("\n")], {
    encoding: "utf8",
    timeout: GIVE_UP_LIMIT_MS,
  });

describe("runCommand, stopping what the command started", () => {
  it(
    "stops a process that ignored the request, after the command itself stopped",
    { timeout: GIVE_UP_LIMIT_MS },
    () =>
      withGrandchild(async (childScript) => {
        assert.deepEqual(await node(childScript, { timeout_ms: SHORT_MS }), {
          ok: false,
          failure: { kind: "timed-out", timeout_ms: SHORT_MS },
        });
      }, IGNORES_STOP),
  );

  it("stops them when this process exits first", { timeout: GIVE_UP_LIMIT_MS }, () =>
    withGrandchild((childScript, pidFile) => {
      const result = runInOwnProcess([
        'import { existsSync } from "node:fs";',
        `import { runCommand } from ${JSON.stringify(runnerUrl)};`,
        `void runCommand({ command: process.execPath, args: ["-e", ${JSON.stringify(childScript)}], input: "", shell: false, timeout_ms: ${LONG_MS} });`,
        `const started = setInterval(() => { if (existsSync(${JSON.stringify(pidFile)})) { clearInterval(started); setTimeout(() => process.exit(0), ${SHORT_MS}); } }, 20);`,
      ]);
      assert.equal(result.error, undefined);
      assert.equal(result.status, 0, String(result.stderr));
    }, IGNORES_STOP),
  );
});

describe("afterTimeout", () => {
  it("does nothing on a timeout once undone, however long after", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const controller = new AbortController();
    const called: string[] = [];
    const forget = afterTimeout(
      controller.signal,
      () => called.push("kill"),
      () => called.push("give up"),
    );
    forget();
    controller.abort();
    t.mock.timers.tick(LONG_MS);
    assert.deepEqual(called, []);
  });

  it("kills nothing when the command ends between the timeout and the kill", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const controller = new AbortController();
    const called: string[] = [];
    const forget = afterTimeout(
      controller.signal,
      () => called.push("kill"),
      () => called.push("give up"),
    );
    controller.abort();
    t.mock.timers.tick(1);
    forget();
    t.mock.timers.tick(LONG_MS);
    assert.deepEqual(called, []);
  });

  it("kills and then gives up when the timeout comes first", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const controller = new AbortController();
    const called: string[] = [];
    afterTimeout(
      controller.signal,
      () => called.push("kill"),
      () => called.push("give up"),
    );
    controller.abort();
    t.mock.timers.tick(LONG_MS);
    assert.deepEqual(called, ["kill", "give up"]);
  });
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
