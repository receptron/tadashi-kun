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
    'fs.appendFileSync(log, JSON.stringify({ args, cwd: process.cwd(), input, schema }) + "\\n");',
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

const withCodex = async (
  replies: string[],
  use: (dir: string, run: () => Promise<unknown>) => Promise<void>,
  exitCode = 0,
): Promise<void> => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-codex-test-"));
  const before = process.env.PATH;
  process.env.PATH = `${fakeCodex(dir, replies, exitCode)}${path.delimiter}${before ?? ""}`;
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
      assert.equal(call.args[call.args.indexOf("--cd") + 1], ".");
      assert.equal(call.args.at(-1), "-");
      assert.notEqual(path.resolve(call.cwd), path.resolve(process.cwd()));
      assert.equal(existsSync(call.cwd), false);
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

describe("createCodexGenerator, when the answer does not fit", SHEBANG_SKIP, () => {
  it("asks once more, with the reason", async () => {
    await withCodex(['{"answer":"x"}', GOOD], async (dir, run) => {
      assert.deepEqual(await run(), { answer: 7, note: "ok" });
      const calls = callsIn(dir);
      assert.equal(calls.length, 2);
      assert.match(calls[1]?.input ?? "", /前回の答えは次の理由で受け付けられませんでした/);
      assert.match(calls[1]?.input ?? "", /expected number, received string\n\s+→ at answer/);
      assert.doesNotMatch(calls[0]?.input ?? "", /expected number/);
    });
  });

  it("gives up after the second answer that does not fit", async () => {
    await withCodex(["no json", "still none"], async (dir, run) => {
      await assert.rejects(run, /codex コマンドの答えを決まった形として読めませんでした/);
      assert.equal(callsIn(dir).length, 2);
      callsIn(dir).forEach((call) => assert.equal(existsSync(call.cwd), false, call.cwd));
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
        assert.equal(existsSync(callsIn(dir)[0]?.cwd ?? ""), false);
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

describe("createCodexGenerator, found through a relative PATH entry", SHEBANG_SKIP, () => {
  it("runs the same codex it found, though it runs in another folder", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-codex-test-"));
    const before = { cwd: process.cwd(), path: process.env.PATH };
    fakeCodex(dir, [GOOD]);
    process.chdir(dir);
    process.env.PATH = `bin${path.delimiter}${before.path ?? ""}`;
    try {
      assert.deepEqual(await createGenerator("codex", "m-2")(schema, PROMPT), {
        answer: 7,
        note: "ok",
      });
      assert.equal(callsIn(dir).length, 1);
    } finally {
      process.chdir(before.cwd);
      process.env.PATH = before.path;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
