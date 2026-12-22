import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { commandFailureText } from "../src/core/commandFailure.js";
import {
  afterTimeout,
  KILL_GRACE_MS,
  runCommand,
  stopRunningCommands,
  type CommandRun,
} from "../src/node/commandRun.js";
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
// Long enough for a loaded machine to start the child and the grandchild before the timeout.
const STARTUP_MS = 3 * 1000;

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

type Grandchild = {
  // Whether it ignores a request to stop.
  ignoresStop: boolean;
  // Whether it holds the command's pipes, which keeps "close" from coming while it lives.
  holdsPipes: boolean;
  // Started through a process that exits at once, so it has no parent left to be found by.
  outOfReach: boolean;
};

// Node puts a child in a job that ends with its parent on Windows; detached, the holder leaves that job.
const spawnNode = (body: string, stdio: string, detached = false): string =>
  `require("child_process").spawn(process.execPath,["-e",${JSON.stringify(body)}],{stdio:"${stdio}",detached:${String(detached)}})`;

// The grandchild records its own pid, after it is ready, so a recorded pid is a ready one.
const childScriptFor = (shape: Grandchild, pidFile: string): string => {
  const ready = `require("fs").writeFileSync(${JSON.stringify(pidFile)},String(process.pid))`;
  const ignore = shape.ignoresStop ? 'process.on("SIGTERM",()=>{});' : "";
  const grandchild = spawnNode(
    `${ignore}${ready};setTimeout(()=>{},${LONG_MS})`,
    shape.holdsPipes ? "inherit" : "ignore",
    shape.outOfReach && process.platform === "win32",
  );
  const started = shape.outOfReach
    ? spawnNode(`${grandchild};process.exit(0)`, "inherit")
    : grandchild;
  return `${started};setTimeout(()=>{},${LONG_MS})`;
};

const withGrandchild = async (
  shape: Grandchild,
  use: (childScript: string, pidFile: string) => Promise<void> | void,
): Promise<void> => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-run-"));
  const pidFile = path.join(dir, "grandchild");
  const gone = { confirmed: false };
  try {
    await use(childScriptFor(shape, pidFile), pidFile);
    // Otherwise a child that never started one times out the same way, and the test proves nothing.
    const grandchild = recordedPid(pidFile) ?? assert.fail("no grandchild started");
    // Still alive: the runner gave up on it rather than seeing the pipes close.
    if (shape.outOfReach) {
      gone.confirmed = !isAlive(grandchild);
      return assert.equal(gone.confirmed, false, "the holder ended early");
    }
    await waitUntilGone(grandchild);
    gone.confirmed = true;
  } finally {
    // A number seen gone may already be someone else's.
    if (!gone.confirmed) killRecorded(pidFile);
    rmSync(dir, { recursive: true, force: true });
  }
};

const timesOut = async (childScript: string): Promise<void> => {
  assert.deepEqual(await node(childScript, { timeout_ms: STARTUP_MS }), {
    ok: false,
    failure: { kind: "timed-out", timeout_ms: STARTUP_MS },
  });
};

// Timers may fire a little early against Date.now(), so the bounds allow this much.
const CLOCK_SLACK_MS = 200;
const GIVE_UP_AFTER_MS = STARTUP_MS + 2 * KILL_GRACE_MS - CLOCK_SLACK_MS;

const elapsedMs = async (run: () => Promise<void> | void): Promise<number> => {
  const started = Date.now();
  await run();
  return Date.now() - started;
};

// Giving up comes only after both grace periods; anything sooner means the pipes closed by themselves.
const givesUp = async (childScript: string): Promise<void> => {
  const took = await elapsedMs(() => timesOut(childScript));
  assert.ok(took >= GIVE_UP_AFTER_MS, `returned after ${took} ms, before giving up`);
};

const runnerUrl = pathToFileURL(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "node", "commandRun.ts"),
).href;

const runInOwnProcess = (lines: string[]): ReturnType<typeof spawnSync> =>
  spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", lines.join("\n")], {
    encoding: "utf8",
    timeout: GIVE_UP_LIMIT_MS,
  });

const runnerCall = (childScript: string, timeout_ms: number): string =>
  `runCommand({ command: process.execPath, args: ["-e", ${JSON.stringify(childScript)}], input: "", shell: false, timeout_ms: ${timeout_ms} })`;

const OUT_OF_REACH: Grandchild = { ignoresStop: false, holdsPipes: true, outOfReach: true };

describe("runCommand, when a process it cannot find holds the pipes", () => {
  it(
    "still gives up after a timeout, though the pipes never close",
    { timeout: GIVE_UP_LIMIT_MS },
    () => withGrandchild(OUT_OF_REACH, givesUp),
  );

  it("lets its own process exit once it gives up", { timeout: GIVE_UP_LIMIT_MS }, () =>
    withGrandchild(OUT_OF_REACH, async (childScript) => {
      const box: { result: ReturnType<typeof spawnSync> | null } = { result: null };
      const took = await elapsedMs(() => {
        box.result = runInOwnProcess([
          `import { runCommand } from ${JSON.stringify(runnerUrl)};`,
          `const outcome = await ${runnerCall(childScript, STARTUP_MS)};`,
          "console.log(JSON.stringify(outcome));",
        ]);
      });
      const result = box.result ?? assert.fail("the runner did not run");
      assert.ok(took >= GIVE_UP_AFTER_MS, `returned after ${took} ms, before giving up`);
      assert.equal(result.error, undefined);
      assert.equal(result.status, 0, String(result.stderr));
      assert.match(String(result.stdout), /"kind":"timed-out"/);
    }),
  );
});

describe("runCommand, stopping what the command started", () => {
  const shapes: [string, Grandchild][] = [
    ["one that stops when asked", { ignoresStop: false, holdsPipes: true, outOfReach: false }],
    [
      "one that ignores the request, after the command itself stopped",
      { ignoresStop: true, holdsPipes: false, outOfReach: false },
    ],
    [
      "one that ignores the request and holds the pipes",
      { ignoresStop: true, holdsPipes: true, outOfReach: false },
    ],
  ];
  shapes.forEach(([name, shape]) => {
    it(`stops ${name}`, { timeout: GIVE_UP_LIMIT_MS }, () => withGrandchild(shape, timesOut));
  });

  it(
    "asks first, so one that stops when asked ends before the kill",
    { timeout: GIVE_UP_LIMIT_MS },
    () =>
      withGrandchild(shapes[0][1], async (childScript) => {
        const took = await elapsedMs(() => timesOut(childScript));
        assert.ok(took < STARTUP_MS + KILL_GRACE_MS, `took ${took} ms, as long as a kill`);
      }),
  );

  it("stops them when this process exits first", { timeout: GIVE_UP_LIMIT_MS }, () =>
    withGrandchild(
      { ignoresStop: true, holdsPipes: false, outOfReach: false },
      (childScript, pidFile) => {
        const result = runInOwnProcess([
          'import { existsSync } from "node:fs";',
          `import { runCommand } from ${JSON.stringify(runnerUrl)};`,
          `void ${runnerCall(childScript, LONG_MS)};`,
          `const started = setInterval(() => { if (existsSync(${JSON.stringify(pidFile)})) { clearInterval(started); process.exit(0); } }, 20);`,
        ]);
        assert.equal(result.error, undefined);
        assert.equal(result.status, 0, String(result.stderr));
      },
    ),
  );
});

const recorded = async (pidFile: string): Promise<void> => {
  const deadline = Date.now() + STARTUP_MS;
  const poll = async (): Promise<void> => {
    if (recordedPid(pidFile) !== null) return;
    if (Date.now() > deadline) assert.fail("no grandchild started");
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    await poll();
  };
  await poll();
};

describe("stopRunningCommands", () => {
  it(
    "stops what a running command started, before any timeout",
    { timeout: GIVE_UP_LIMIT_MS },
    () =>
      withGrandchild(
        { ignoresStop: false, holdsPipes: true, outOfReach: false },
        async (childScript, pidFile) => {
          const outcome = node(childScript, { timeout_ms: LONG_MS });
          await recorded(pidFile);
          stopRunningCommands();
          assert.match(JSON.stringify(await outcome), /"ok":false/);
        },
      ),
  );
});

// A command that notes the request to stop and keeps running, so only a kill ends it.
const stubbornRoot = (pidFile: string, asked: string): string =>
  [
    `process.on("SIGTERM",()=>require("fs").writeFileSync(${JSON.stringify(asked)},""));`,
    `require("fs").writeFileSync(${JSON.stringify(pidFile)},String(process.pid));`,
    `setTimeout(()=>{},${LONG_MS});`,
  ].join("");

const POSIX_ONLY = {
  skip: process.platform === "win32" ? "Windows stops a tree at once, without asking" : false,
  timeout: GIVE_UP_LIMIT_MS,
};

describe("runCommand, when the command ignores a request to stop", () => {
  it("asks it first, then kills it after one grace period", POSIX_ONLY, async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-run-"));
    const pidFile = path.join(dir, "root");
    const asked = path.join(dir, "asked");
    const gone = { confirmed: false };
    try {
      const took = await elapsedMs(() => timesOut(stubbornRoot(pidFile, asked)));
      assert.ok(existsSync(asked), "it was killed without being asked");
      assert.ok(took >= STARTUP_MS + KILL_GRACE_MS - CLOCK_SLACK_MS, `killed after ${took} ms`);
      assert.ok(took < GIVE_UP_AFTER_MS, `took ${took} ms: it was never killed`);
      await waitUntilGone(recordedPid(pidFile) ?? assert.fail("the command did not start"));
      gone.confirmed = true;
    } finally {
      if (!gone.confirmed) killRecorded(pidFile);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("runCommand, through a shell", () => {
  it(
    "stops the program the shell started, not only the shell",
    { timeout: GIVE_UP_LIMIT_MS },
    async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-run-"));
      const pidFile = path.join(dir, "worker");
      const script = path.join(dir, "worker.js");
      const gone = { confirmed: false };
      writeFileSync(
        script,
        `require("fs").writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setTimeout(()=>{},${LONG_MS});`,
      );
      try {
        const outcome = await runCommand({
          command: `"${process.execPath}"`,
          args: [`"${script}"`],
          input: "",
          shell: true,
          timeout_ms: STARTUP_MS,
        });
        assert.deepEqual(outcome, {
          ok: false,
          failure: { kind: "timed-out", timeout_ms: STARTUP_MS },
        });
        await waitUntilGone(recordedPid(pidFile) ?? assert.fail("the worker did not start"));
        gone.confirmed = true;
      } finally {
        if (!gone.confirmed) killRecorded(pidFile);
        rmSync(dir, { recursive: true, force: true });
      }
    },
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

describe("afterTimeout, when it acts", () => {
  it("kills one grace period after the timeout, and gives up after two", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const controller = new AbortController();
    const called: string[] = [];
    afterTimeout(
      controller.signal,
      () => called.push("kill"),
      () => called.push("give up"),
    );
    controller.abort();
    t.mock.timers.tick(KILL_GRACE_MS - 1);
    assert.deepEqual(called, []);
    t.mock.timers.tick(1);
    assert.deepEqual(called, ["kill"]);
    t.mock.timers.tick(KILL_GRACE_MS - 1);
    assert.deepEqual(called, ["kill"]);
    t.mock.timers.tick(1);
    assert.deepEqual(called, ["kill", "give up"]);
  });
});

// A program found through a relative PATH entry, started from another folder: the check that
// found it ran here, so the run must find the same one.
const withRelativeBin = (workName: string, body: (work: string, other: string) => void): void => {
  const root = mkdtempSync(path.join(os.tmpdir(), "tadashi-path-"));
  try {
    const work = path.join(root, workName);
    const other = path.join(root, "other");
    mkdirSync(path.join(work, "bin"), { recursive: true });
    mkdirSync(path.join(other, "bin"), { recursive: true });
    // The same name in the other folder's bin, which a search from there would find instead.
    [
      [work, "found-here"],
      [other, "found-there"],
    ].forEach(([folder, said]) => {
      const program = path.join(folder, "bin", "relative-program");
      writeFileSync(program, `#!/bin/sh\necho ${said}\n`);
      chmodSync(program, 0o755);
    });
    // A later entry with the same program, and an earlier one where the name is a folder.
    mkdirSync(path.join(work, "later"));
    writeFileSync(path.join(work, "later", "relative-program"), "#!/bin/sh\necho found-later\n");
    chmodSync(path.join(work, "later", "relative-program"), 0o755);
    mkdirSync(path.join(work, "folder", "relative-program"), { recursive: true });
    const otherOnly = path.join(other, "bin", "other-only");
    writeFileSync(otherOnly, "#!/bin/sh\necho found-there\n");
    chmodSync(otherOnly, 0o755);
    body(work, other);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

// Runs a command from work, with PATH naming a bin relative to work, in the folder other.
type RelativeRun = { binEntry?: string; command?: string };

const runFromRelativeBin = (
  work: string,
  other: string,
  { binEntry = "bin", command = "relative-program" }: RelativeRun = {},
): SpawnSyncReturns<string> => {
  const lines = [
    `import { runCommand } from ${JSON.stringify(runnerUrl)};`,
    `const outcome = await runCommand({ command: ${JSON.stringify(command)}, args: [], input: "", shell: false, timeout_ms: ${LONG_MS}, cwd: ${JSON.stringify(other)} });`,
    "process.stdout.write(JSON.stringify(outcome));",
  ];
  return spawnSync(
    process.execPath,
    ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", lines.join("\n")],
    {
      cwd: work,
      encoding: "utf8",
      timeout: GIVE_UP_LIMIT_MS,
      env: { ...process.env, PATH: `${binEntry}:${path.dirname(process.execPath)}` },
    },
  );
};

const POSIX_PATH = {
  skip: process.platform === "win32" ? "Windows starts commands through cmd" : false,
};

describe("runCommand, in another folder with a relative PATH entry", () => {
  it("finds the program the entry names from this folder", POSIX_PATH, () =>
    withRelativeBin("work", (work, other) => {
      const result = runFromRelativeBin(work, other);
      assert.equal(
        result.stdout,
        JSON.stringify({ ok: true, stdout: "found-here\n" }),
        result.stderr,
      );
    }),
  );

  it("finds it from a folder whose name holds a colon", POSIX_PATH, () =>
    withRelativeBin("wo:rk", (work, other) => {
      const result = runFromRelativeBin(work, other);
      assert.equal(
        result.stdout,
        JSON.stringify({ ok: true, stdout: "found-here\n" }),
        result.stderr,
      );
    }),
  );

  it("finds it through an entry too long to be searched from the other folder", POSIX_PATH, () =>
    withRelativeBin("work", (work, other) => {
      const result = runFromRelativeBin(work, other, { binEntry: `${"./".repeat(500)}bin` });
      assert.equal(
        result.stdout,
        JSON.stringify({ ok: true, stdout: "found-here\n" }),
        result.stderr,
      );
    }),
  );

  it("takes the first entry that has it, passing over a folder of the same name", POSIX_PATH, () =>
    withRelativeBin("work", (work, other) => {
      const result = runFromRelativeBin(work, other, { binEntry: "folder:bin:later" });
      assert.equal(
        result.stdout,
        JSON.stringify({ ok: true, stdout: "found-here\n" }),
        result.stderr,
      );
    }),
  );

  it("does not start a program found only from the other folder", POSIX_PATH, () =>
    withRelativeBin("work", (work, other) => {
      const result = runFromRelativeBin(work, other, { command: "other-only" });
      assert.equal(
        result.stdout,
        JSON.stringify({
          ok: false,
          failure: { kind: "not-started", detail: "other-only が PATH に見つかりません" },
        }),
        result.stderr,
      );
    }),
  );
});
