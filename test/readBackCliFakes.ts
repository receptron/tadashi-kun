import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { splitArticles } from "../src/core/articles.js";
import { lineMarks } from "../src/core/lineMarks.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { calledIn, claudeReplyLine } from "./cliFakes.js";

export const examplesDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "examples",
);
export const NAME = "出張規程-修正版";

// The bundled state does not record which text and lines it was made from; a real run would have.
export const copied = (dir: string, name: string = NAME): string => {
  const source = path.join(dir, `${name}.txt`);
  copyFileSync(path.join(examplesDir, `${name}.txt`), source);
  const state: unknown = JSON.parse(
    readFileSync(path.join(examplesDir, `${name}.tadashi.json`), "utf8"),
  );
  assert.ok(typeof state === "object" && state !== null);
  const text = readFileSync(source, "utf8");
  const withDigest = {
    ...state,
    sourceDigest: sourceDigest(text),
    lines: lineMarks(splitArticles(text)),
  };
  writeFileSync(path.join(dir, `${name}.tadashi.json`), JSON.stringify(withDigest));
  return source;
};

// A claude that marks it was called, or fails. It reads every example as "a day trip is not paid"
// and answers a read-back with the first line as different.
export const answeringClaude = (dir: string, fails: boolean): string => {
  const bin = path.join(dir, "fake-bin");
  const readBack = '{ results: [{ number: 1, verdict: "different", note: "試しの違い" }] }';
  const example =
    '{ id, premise: [{ predicate: "DayTrip", negated: false }], expected: [{ index: 0, literal: { predicate: "Paid", negated: true } }], unsupported: [] }';
  const script = [
    "#!/usr/bin/env node",
    'const fs = process.getBuiltinModule("node:fs");',
    'if (process.argv.includes("--version")) process.exit(0);',
    "const chunks = [];",
    'process.stdin.on("data", (chunk) => chunks.push(chunk));',
    'process.stdin.on("end", () => {',
    `  fs.writeFileSync(${JSON.stringify(calledIn(dir))}, "");`,
    ...(fails ? ["  process.exit(3);"] : []),
    '  const prompt = Buffer.concat(chunks).toString("utf8");',
    `  const examples = [...prompt.matchAll(/### (e\\d+)\\n/gu)].map(([, id]) => (${example}));`,
    `  const answer = examples.length > 0 ? { examples } : ${readBack};`,
    `  ${claudeReplyLine("answer")}`,
    "});",
  ].join("\n");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};
