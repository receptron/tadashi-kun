import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { z } from "zod";
import { createGenerator } from "../src/node/llm.js";
import { claudeJsonSchema } from "../src/core/claudeJsonSchema.js";
import { DECLARED_DRAFT_ERROR, refuseDeclaredDraftLine, SHEBANG_SKIP } from "./cliFakes.js";

const schema = z.object({ answer: z.number(), note: z.string() });
const PROMPT = { system: "指示です", user: "本文です" };

// What the fake prints for one call: given --json-schema it prints `structured`, else `text`.
type Reply = { structured?: string; text?: string; stderr?: string; exitCode?: number };

const structured = (value: unknown, extra: Record<string, unknown> = {}): Reply => ({
  structured: JSON.stringify({ ...extra, structured_output: value }),
});
const asText = (result: string): Reply => ({ text: JSON.stringify({ result }) });

// A claude that keeps each input and its arguments, and answers with the next of its replies.
const fakeClaude = (dir: string, replies: Reply[]): string => {
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "calls.json");
  const script = [
    "#!/usr/bin/env node",
    'const fs = process.getBuiltinModule("node:fs");',
    `const log = ${JSON.stringify(log)};`,
    'const calls = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")) : [];',
    'calls.push({ input: fs.readFileSync(0, "utf8"), args: process.argv.slice(2) });',
    "fs.writeFileSync(log, JSON.stringify(calls));",
    `const reply = ${JSON.stringify(replies)}[calls.length - 1] ?? {};`,
    refuseDeclaredDraftLine,
    'const withSchema = process.argv.includes("--json-schema");',
    'process.stderr.write(reply.stderr ?? "");',
    'process.stdout.write((withSchema ? reply.structured : reply.text) ?? "");',
    "process.exit(reply.exitCode ?? 0);",
  ].join("\n");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

type Call = { input: string; args: string[] };
const callsIn = (dir: string): Call[] =>
  z
    .array(z.object({ input: z.string(), args: z.array(z.string()) }))
    .parse(JSON.parse(readFileSync(path.join(dir, "calls.json"), "utf8")));

const withFakeClaude = async (
  replies: Reply[],
  body: (generate: ReturnType<typeof createGenerator>, dir: string) => Promise<void>,
) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-claude-test-"));
  const before = process.env.PATH;
  process.env.PATH = `${fakeClaude(dir, replies)}${path.delimiter}${before ?? ""}`;
  try {
    await body(createGenerator("claude", null), dir);
  } finally {
    process.env.PATH = before;
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("createClaudeGenerator with the answer's format", SHEBANG_SKIP, () => {
  it("passes the schema in --json-schema and takes structured_output over the text", () =>
    withFakeClaude(
      [structured({ answer: 7, note: "ok" }, { result: '答え: {"answer":1,"note":"x"}' })],
      async (generate, dir) => {
        assert.deepEqual(await generate(schema, PROMPT), { answer: 7, note: "ok" });
        const [call] = callsIn(dir);
        const at = call?.args.indexOf("--json-schema") ?? -1;
        assert.ok(at >= 0, JSON.stringify(call?.args));
        const argument = call?.args[at + 1] ?? "";
        assert.equal(argument, JSON.stringify(claudeJsonSchema(schema)));
        assert.ok(!("$schema" in z.record(z.string(), z.unknown()).parse(JSON.parse(argument))));
      },
    ));

  it("asks once more, with the reason, when structured_output does not fit", () =>
    withFakeClaude(
      [
        structured({ answer: "x", note: "ok" }, { result: '{"answer":1,"note":"x"}' }),
        structured({ answer: 7, note: "ok" }),
      ],
      async (generate, dir) => {
        assert.deepEqual(await generate(schema, PROMPT), { answer: 7, note: "ok" });
        const [first, second] = callsIn(dir);
        assert.doesNotMatch(first?.input ?? "", /受け付けられませんでした/);
        assert.match(
          second?.input ?? "",
          /直して返してください: 答えが JSON スキーマに合いませんでした。$/,
        );
        assert.doesNotMatch(second?.input ?? "", /received string/);
      },
    ));

  it("never digs the answer out of result when structured_output is missing", () =>
    withFakeClaude(
      [
        { structured: JSON.stringify({ result: '{"answer":1,"note":"x"}' }) },
        { structured: JSON.stringify({ result: '{"answer":1,"note":"x"}' }) },
      ],
      async (generate, dir) => {
        await assert.rejects(generate(schema, PROMPT), /structured_output がありません/u);
        assert.equal(callsIn(dir).length, 2);
        assert.match(
          callsIn(dir)[1]?.input ?? "",
          /直して返してください: コマンドの出力が決まった形ではありませんでした。$/u,
        );
      },
    ));

  it("stops without asking again when the command reports an error", () =>
    withFakeClaude(
      [structured({ answer: 7, note: "ok" }, { is_error: true, result: "認証に失敗しました" })],
      async (generate, dir) => {
        await assert.rejects(
          generate(schema, PROMPT),
          /答えを返しませんでした: 認証に失敗しました/u,
        );
        assert.equal(callsIn(dir).length, 1);
      },
    ));
});
describe("createClaudeGenerator and the declared JSON Schema draft", SHEBANG_SKIP, () => {
  it("has a fake that refuses a declared draft as Claude Code 2.1.358 does", () =>
    withFakeClaude([structured({ answer: 7, note: "ok" })], async (__generate, dir) => {
      const declared = JSON.stringify(z.toJSONSchema(schema));
      const run = spawnSync(path.join(dir, "bin", "claude"), ["--json-schema", declared], {
        encoding: "utf8",
        input: "",
      });
      assert.equal(run.status, 1);
      assert.equal(run.stderr, `${DECLARED_DRAFT_ERROR}\n`);
    }));

  it("is not refused by a claude that will not load the declared draft", () =>
    withFakeClaude([structured({ answer: 7, note: "ok" })], async (generate, dir) => {
      assert.deepEqual(await generate(schema, PROMPT), { answer: 7, note: "ok" });
      assert.equal(callsIn(dir).length, 1);
    }));
});

const UNKNOWN_OPTION: Reply = {
  stderr: "error: unknown option '--json-schema'\n",
  exitCode: 1,
  text: JSON.stringify({ result: '{"answer":7,"note":"ok"}' }),
};

describe("createClaudeGenerator with an older claude", SHEBANG_SKIP, () => {
  it("asks without the format once the option is unknown, and remembers it", () =>
    withFakeClaude(
      [UNKNOWN_OPTION, asText('{"answer":7,"note":"ok"}'), asText('{"answer":8,"note":"ok"}')],
      async (generate, dir) => {
        assert.deepEqual(await generate(schema, PROMPT), { answer: 7, note: "ok" });
        assert.deepEqual(await generate(schema, PROMPT), { answer: 8, note: "ok" });
        const flags = callsIn(dir).map((call) => call.args.includes("--json-schema"));
        assert.deepEqual(flags, [true, false, false]);
      },
    ));

  it("keeps the re-ask budget for the answer, and a new run tries the format again", () =>
    withFakeClaude(
      [
        UNKNOWN_OPTION,
        asText("読めない答え"),
        asText('{"answer":7,"note":"ok"}'),
        structured({ answer: 9, note: "ok" }),
      ],
      async (generate, dir) => {
        assert.deepEqual(await generate(schema, PROMPT), { answer: 7, note: "ok" });
        assert.deepEqual(await createGenerator("claude", null)(schema, PROMPT), {
          answer: 9,
          note: "ok",
        });
        const calls = callsIn(dir);
        assert.equal(calls[0]?.input, calls[1]?.input);
        assert.notEqual(calls[2]?.input, calls[1]?.input);
        const flags = calls.map((call) => call.args.includes("--json-schema"));
        assert.deepEqual(flags, [true, false, false, true]);
      },
    ));

  it("does not drop the format when the command refuses the schema itself", () =>
    withFakeClaude(
      [{ stderr: "Error: --json-schema is not valid JSON\n", exitCode: 1 }],
      async (generate, dir) => {
        await assert.rejects(generate(schema, PROMPT), /--json-schema is not valid JSON/u);
        assert.equal(callsIn(dir).length, 1);
      },
    ));
});
