import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { z } from "zod";
import { createGenerator } from "../src/node/llm.js";
import { SHEBANG_SKIP } from "./cliFakes.js";

const schema = z.object({ answer: z.number(), note: z.string() });
const PROMPT = { system: "指示です", user: "本文です" };

// A claude that keeps each input it was given and answers with the next of its replies.
const fakeClaude = (dir: string, replies: string[]): string => {
  const bin = path.join(dir, "bin");
  const log = path.join(dir, "inputs.json");
  const script = [
    "#!/usr/bin/env node",
    'const fs = process.getBuiltinModule("node:fs");',
    `const log = ${JSON.stringify(log)};`,
    'const inputs = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")) : [];',
    'inputs.push(fs.readFileSync(0, "utf8"));',
    "fs.writeFileSync(log, JSON.stringify(inputs));",
    `const replies = ${JSON.stringify(replies.map((result) => JSON.stringify({ result })))};`,
    "process.stdout.write(replies[inputs.length - 1] ?? '');",
  ].join("\n");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

const inputsIn = (dir: string): string[] =>
  z.array(z.string()).parse(JSON.parse(readFileSync(path.join(dir, "inputs.json"), "utf8")));

describe("createClaudeGenerator, when the answer does not fit", SHEBANG_SKIP, () => {
  it("asks once more, with the reason it did not fit", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-claude-test-"));
    const before = process.env.PATH;
    process.env.PATH = `${fakeClaude(dir, ['{"answer":"x"}', '{"answer":7,"note":"ok"}'])}${path.delimiter}${before ?? ""}`;
    try {
      assert.deepEqual(await createGenerator("claude", null)(schema, PROMPT), {
        answer: 7,
        note: "ok",
      });
      const [first, second] = inputsIn(dir);
      assert.doesNotMatch(first ?? "", /expected number/);
      assert.match(second ?? "", /expected number, received string\n\s+→ at answer/);
    } finally {
      process.env.PATH = before;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
