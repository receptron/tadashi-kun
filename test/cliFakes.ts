import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { childEnv } from "./cliRun.js";

export const inTempDir = (body: (dir: string) => void): void => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-list-"));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// An agent command that leaves a mark when called, so a test can prove nothing was sent.
export const markingAgent = (dir: string, command: "claude" | "codex"): string => {
  const bin = path.join(dir, "bin");
  const script = [
    "#!/usr/bin/env node",
    'if (process.argv.includes("--version")) process.exit(0);',
    `process.getBuiltinModule("node:fs").writeFileSync(${JSON.stringify(path.join(dir, "called"))}, "");`,
    "process.exit(3);",
  ].join("\n");
  mkdirSync(bin);
  writeFileSync(path.join(bin, command), script, { mode: 0o755 });
  return bin;
};

export const markingClaude = (dir: string): string => markingAgent(dir, "claude");

export const calledIn = (dir: string): string => path.join(dir, "called");

export const envWith = (bin: string): NodeJS.ProcessEnv => ({
  ...childEnv,
  PATH: `${bin}${path.delimiter}${childEnv.PATH ?? ""}`,
});

export const SHEBANG_SKIP = {
  skip: process.platform === "win32" ? "the fake claude is a shebang script" : false,
};

export const assertInOrder = (text: string, parts: string[]): void => {
  const at = parts.map((part) => text.indexOf(part));
  at.forEach((position, index) => assert.ok(position >= 0, `missing ${parts[index]}\n${text}`));
  at.slice(1).forEach((position, index) => assert.ok(at[index] < position, text));
};

// Fakes write formulas in the saved shape, where quantities and each comparison may be absent;
// a reply sends every one of them, empty or null, keeping those the fake gave.
const asReplyShape = (expression: string): string =>
  `((value) => value !== null && typeof value === "object" && Array.isArray(value.rules) && Array.isArray(value.predicates) ? { ...value, quantities: value.quantities ?? [], predicates: value.predicates.map((predicate) => ({ comparison: null, ...predicate })) } : value)(${expression})`;

// Claude Code 2.1.358 refuses a --json-schema that declares a root "$schema"; the fakes do too.
export const DECLARED_DRAFT_ERROR =
  'Error: --json-schema is not a valid JSON Schema: no schema with key or ref "https://json-schema.org/draft/2020-12/schema"';

export const refuseDeclaredDraftLine = `{ const at = process.argv.indexOf("--json-schema"); if (at >= 0 && "$schema" in JSON.parse(process.argv[at + 1] ?? "{}")) { process.stderr.write(${JSON.stringify(DECLARED_DRAFT_ERROR)} + "\\n"); process.exit(1); } }`;

// A line of a fake claude script that answers with the value in `expression`: in structured_output
// when it was given --json-schema, as text in result otherwise, as the real command does.
export const claudeReplyLine = (expression: string): string => {
  const reply = asReplyShape(expression);
  return `${refuseDeclaredDraftLine} process.stdout.write(JSON.stringify(process.argv.includes("--json-schema") ? { structured_output: ${reply} } : { result: JSON.stringify(${reply}) }));`;
};
