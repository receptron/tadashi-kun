import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { z } from "zod";
import type { BackendName } from "../src/core/backend.js";
import { createGenerator } from "../src/node/llm.js";
import { SHEBANG_SKIP } from "./cliFakes.js";

const schema = z.object({ answer: z.number(), note: z.string() });
const PROMPT = { system: "指示です", user: "本文です" };

const callSchema = z.object({
  args: z.array(z.string()),
  cwd: z.string(),
  schemaInFolder: z.boolean(),
  input: z.string(),
  schema: z.record(z.string(), z.unknown()),
});
type Call = z.infer<typeof callSchema>;

// A codex that answers with the next of the given replies and records each call.
const fakeCodex = (dir: string, replies: string[], exitCode = 0): string => {
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "calls.jsonl");
  const script = [
    "#!/usr/bin/env node",
    'const fs = process.getBuiltinModule("node:fs");',
    'const path = process.getBuiltinModule("node:path");',
    "const args = process.argv.slice(2);",
    "const after = (flag) => args[args.indexOf(flag) + 1];",
    'const input = fs.readFileSync(0, "utf8");',
    `const log = ${JSON.stringify(log)};`,
    'const done = fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\\n").filter(Boolean).length : 0;',
    'const schema = JSON.parse(fs.readFileSync(after("--output-schema"), "utf8"));',
    'const schemaInFolder = fs.existsSync(path.join(after("--cd"), "schema.json"));',
    'fs.appendFileSync(log, JSON.stringify({ args, cwd: process.cwd(), input, schema, schemaInFolder }) + "\\n");',
    `const replies = ${JSON.stringify(replies)};`,
    'if (done < replies.length) fs.writeFileSync(after("--output-last-message"), replies[done]);',
    'process.stderr.write("codex said no");',
    `process.exit(${exitCode});`,
  ].join("\n");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "codex"), script, { mode: 0o755 });
  return bin;
};

const callsIn = (dir: string): Call[] => {
  const log = path.join(dir, "calls.jsonl");
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => callSchema.parse(JSON.parse(line)));
};

const IS_WINDOWS = process.platform === "win32";

// The folder codex was given: --cd on POSIX, the working folder on Windows.
const agentFolder = (call: Call): string =>
  IS_WINDOWS ? call.cwd : (call.args[call.args.indexOf("--cd") + 1] ?? "");

// Behind the fake on PATH: if the fake is missed, this one fails at once instead of a real codex
// on the machine receiving the test prompt.
const decoyCodex = (dir: string): string => {
  const bin = path.join(dir, "decoy");
  mkdirSync(bin, { recursive: true });
  const script = ["#!/bin/sh", 'echo "decoy codex: the fake was not found" >&2', "exit 97"].join(
    "\n",
  );
  writeFileSync(path.join(bin, "codex"), script, { mode: 0o755 });
  return bin;
};

const withCodex = async (
  replies: string[],
  use: (dir: string, run: () => Promise<unknown>) => Promise<void>,
  exitCode = 0,
  pathEntry: (bin: string) => string = (bin) => bin,
): Promise<void> => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-codex-test-"));
  const before = process.env.PATH;
  const bin = fakeCodex(dir, replies, exitCode);
  const decoy = decoyCodex(dir);
  process.env.PATH = [pathEntry(bin), decoy, before ?? ""].join(path.delimiter);
  try {
    await use(dir, () => createGenerator("codex", "m-2")(schema, PROMPT));
  } finally {
    process.env.PATH = before;
    rmSync(dir, { recursive: true, force: true });
  }
};

const GOOD = '{"answer":7,"note":"ok"}';

describe("createCodexGenerator", SHEBANG_SKIP, () => {
  it("returns the answer codex wrote", async () => {
    await withCodex([GOOD], async (_dir, run) => {
      assert.deepEqual(await run(), { answer: 7, note: "ok" });
    });
  });

  it("runs read-only, in an empty folder of its own that is removed afterwards", async () => {
    await withCodex([GOOD], async (dir, run) => {
      await run();
      const [call] = callsIn(dir);
      assert.ok(call);
      ["exec", "--sandbox", "read-only", "--ephemeral", "--skip-git-repo-check"].forEach((arg) =>
        assert.ok(call.args.includes(arg), arg),
      );
      assert.equal(call.args[call.args.indexOf("--model") + 1], "m-2");
      assert.equal(call.args.at(-1), "-");
      const folder = agentFolder(call);
      assert.ok(call.schemaInFolder, "--cd names the folder holding the schema");
      assert.notEqual(path.resolve(folder), path.resolve(process.cwd()));
      assert.equal(existsSync(folder), false);
      // Started from here, so a relative PATH entry finds the codex a check from here found.
      if (!IS_WINDOWS) assert.equal(path.resolve(call.cwd), path.resolve(process.cwd()));
      if (IS_WINDOWS) assert.equal(call.args[call.args.indexOf("--cd") + 1], ".");
    });
  });

  it("gives the prompt on standard input and a strict schema in a file", async () => {
    await withCodex([GOOD], async (dir, run) => {
      await run();
      const [call] = callsIn(dir);
      assert.ok(call?.input.includes("指示です") && call.input.includes("本文です"));
      const { type, properties, required, additionalProperties } = call?.schema ?? {};
      assert.deepEqual(
        { type, properties, required, additionalProperties },
        {
          type: "object",
          properties: { answer: { type: "number" }, note: { type: "string" } },
          required: ["answer", "note"],
          additionalProperties: false,
        },
      );
    });
  });
});

describe("createCodexGenerator, found through a relative PATH entry", SHEBANG_SKIP, () => {
  it("runs the codex that entry names from here", async () => {
    const relative = (bin: string): string => path.relative(process.cwd(), bin);
    await withCodex(
      [GOOD],
      async (_dir, run) => {
        assert.deepEqual(await run(), { answer: 7, note: "ok" });
      },
      0,
      relative,
    );
  });
});

describe("createCodexGenerator, with a relative temporary folder", SHEBANG_SKIP, () => {
  it("gives codex its folder as an absolute path", async () => {
    const before = process.env.TMPDIR;
    const base = mkdtempSync(path.join(os.tmpdir(), "tadashi-relative-tmp-"));
    process.env.TMPDIR = path.relative(process.cwd(), base);
    try {
      await withCodex([GOOD], async (dir, run) => {
        await run();
        const [call] = callsIn(dir);
        assert.ok(call);
        assert.ok(call.schemaInFolder);
        if (!IS_WINDOWS) assert.ok(path.isAbsolute(agentFolder(call)), agentFolder(call));
      });
    } finally {
      if (before === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = before;
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("createCodexGenerator, when the answer does not fit", SHEBANG_SKIP, () => {
  it("asks once more, with the reason", async () => {
    await withCodex(['{"answer":"x"}', GOOD], async (dir, run) => {
      assert.deepEqual(await run(), { answer: 7, note: "ok" });
      const calls = callsIn(dir);
      assert.equal(calls.length, 2);
      assert.match(calls[1]?.input ?? "", /前回の答えは次の理由で受け付けられませんでした/);
      assert.match(
        calls[1]?.input ?? "",
        /直して返してください: 答えが JSON スキーマに合いませんでした。/,
      );
      calls.forEach((call) => assert.doesNotMatch(call.input, /received string/));
    });
  });

  it("gives up after the second answer that does not fit", async () => {
    await withCodex(["no json", "still none"], async (dir, run) => {
      await assert.rejects(run, /codex コマンドの答えを決まった形として読めませんでした/);
      assert.equal(callsIn(dir).length, 2);
      callsIn(dir).forEach((call) => assert.equal(existsSync(agentFolder(call)), false));
    });
  });

  it("asks again when the answer is wrapped in something larger", async () => {
    await withCodex([`[${GOOD}]`, GOOD], async (dir, run) => {
      assert.deepEqual(await run(), { answer: 7, note: "ok" });
      assert.equal(callsIn(dir).length, 2);
    });
  });

  it("does not reuse an answer left by the call before", async () => {
    await withCodex(['{"answer":"x"}'], async (dir, run) => {
      await assert.rejects(run, /答えに JSON が見つかりません/);
      assert.equal(callsIn(dir).length, 2);
    });
  });

  it("passes on codex's own reason when it fails", async () => {
    await withCodex(
      [GOOD],
      async (dir, run) => {
        await assert.rejects(
          run,
          /codex コマンドが終了値 4 で終わりました: codex said no.*codex login/,
        );
        assert.equal(callsIn(dir).length, 1);
        const [call] = callsIn(dir);
        assert.ok(call);
        assert.equal(existsSync(agentFolder(call)), false);
      },
      4,
    );
  });
});

describe("createGenerator", () => {
  it("refuses a model name a shell would split or expand, before running anything", () => {
    const backends: BackendName[] = ["claude", "codex", "api", "openai"];
    backends.forEach((backend) =>
      assert.throws(
        () => createGenerator(backend, "m & calc", { OPENAI_API_KEY: "k" }),
        /--model の名前に使えない文字があります/,
      ),
    );
  });
});
