import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { splitArticles } from "../src/core/articles.js";
import { lineMarks } from "../src/core/lineMarks.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { claudeReplyLine } from "./cliFakes.js";
import { childEnv, cli } from "./cliRun.js";
import { examplesDir } from "./readBackCliFakes.js";

export const CLEAN = "出張規程-修正版";
export const CONFLICTING = "出張規程";

// Allows asking before a day trip, which 第3条 forbids: one clash to find.
export const MAY_APPLY_ON_DAY_TRIPS = {
  id: "permission1",
  article: "第3条",
  source: "日帰りの出張でも、申請してよい。",
  when: [{ predicate: "DayTrip", negated: false }],
  permits: { predicate: "Applied", negated: false },
};

const READINGS = {
  泊まりの出張: {
    premise: [{ predicate: "DayTrip", negated: true }],
    expected: [{ predicate: "Paid", negated: false }],
  },
};

const READ_BACK_REPLY = '{ results: [{ number: 1, verdict: "different", note: "試しの違い" }] }';

export type FakeMode = "ok" | "fail-permissions" | "fail-second" | "touch-state";

const bundledFormalization = (): unknown => {
  const state: unknown = JSON.parse(
    readFileSync(path.join(examplesDir, `${CLEAN}.tadashi.json`), "utf8"),
  );
  assert.ok(typeof state === "object" && state !== null && "formalization" in state);
  return state.formalization;
};

const permissionLines = (log: string, state: string): string[] => [
  '  if (kind === "permissions") {',
  `    const count = fs.readFileSync(${log}, "utf8").split("\\n").filter((line) => line.includes('"permissions"')).length;`,
  '    if (mode === "fail-permissions" || (mode === "fail-second" && count >= 2)) process.exit(3);',
  `    if (mode === "touch-state") fs.appendFileSync(${state}, " ");`,
  `    ${claudeReplyLine(`{ predicates: [], quantities: [], permissions: [${JSON.stringify(MAY_APPLY_ON_DAY_TRIPS)}], unrepresented: [] }`)}`,
  "    return;",
  "  }",
];

// A claude that logs every prompt with its kind, and answers each kind; FAKE_MODE makes the
// permission requests fail or change the answer file while they are read.
export const permissionClaude = (dir: string, stateFile: string): string => {
  const bin = path.join(dir, "fake-bin");
  const log = JSON.stringify(path.join(dir, "prompts.jsonl"));
  const script = [
    "#!/usr/bin/env node",
    'const fs = process.getBuiltinModule("node:fs");',
    'if (process.argv.includes("--version")) process.exit(0);',
    'const mode = process.env.FAKE_MODE ?? "ok";',
    `const readings = ${JSON.stringify(READINGS)};`,
    "const chunks = [];",
    'process.stdin.on("data", (chunk) => chunks.push(chunk));',
    'process.stdin.on("end", () => {',
    '  const prompt = Buffer.concat(chunks).toString("utf8");',
    '  const kind = prompt.includes("許可だけを読み取り") ? "permissions" : prompt.includes(\'"readings"\') ? "readBack" : prompt.includes(\'"questions"\') ? "questions" : /### e\\d+\\n/u.test(prompt) ? "examples" : "formalize";',
    `  fs.appendFileSync(${log}, JSON.stringify({ kind, prompt }) + "\\n");`,
    ...permissionLines(log, JSON.stringify(stateFile)),
    "  const examples = [...prompt.matchAll(/### (e\\d+)\\n場面: (.*)/gu)].map(([, id, scene]) => ({ id, premise: readings[scene.trim()].premise, expected: readings[scene.trim()].expected.map((literal, index) => ({ index, literal })), unsupported: [] }));",
    `  const answer = kind === "readBack" ? ${READ_BACK_REPLY} : kind === "questions" ? { questions: [] } : kind === "examples" ? { examples } : ${JSON.stringify(bundledFormalization())};`,
    `  ${claudeReplyLine("answer")}`,
    "});",
  ].join("\n");
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

type Sent = { kind: string; prompt: string };

const isSent = (value: unknown): value is Sent =>
  typeof value === "object" && value !== null && "kind" in value && "prompt" in value;

export const sentIn = (dir: string): Sent[] => {
  const file = path.join(dir, "prompts.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line): unknown => JSON.parse(line))
    .filter(isSent);
};

export const ordinarySent = (dir: string): string[] =>
  sentIn(dir)
    .filter((sent) => sent.kind !== "permissions")
    .map((sent) => sent.prompt);

export const permissionsSent = (dir: string): number =>
  sentIn(dir).filter((sent) => sent.kind === "permissions").length;

export const clearSent = (dir: string): void => writeFileSync(path.join(dir, "prompts.jsonl"), "");

// The bundled answers, saved as a real run would have saved them for this text.
export const savedFor = (dir: string, name: string, text: string): string => {
  const source = path.join(dir, `${name}.txt`);
  writeFileSync(source, text);
  const state: unknown = JSON.parse(
    readFileSync(path.join(examplesDir, `${name}.tadashi.json`), "utf8"),
  );
  assert.ok(typeof state === "object" && state !== null);
  const withDigest = {
    ...state,
    sourceDigest: sourceDigest(text),
    lines: lineMarks(splitArticles(text)),
  };
  writeFileSync(path.join(dir, `${name}.tadashi.json`), JSON.stringify(withDigest));
  return source;
};

export const bundledText = (name: string): string =>
  readFileSync(path.join(examplesDir, `${name}.txt`), "utf8");

export const stateIn = (dir: string, name: string): string =>
  path.join(dir, `${name}.tadashi.json`);

export const runIn = (
  dir: string,
  args: string[],
  options: { mode?: FakeMode; input?: string; state: string },
) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    input: options.input ?? "",
    env: {
      ...childEnv,
      FAKE_MODE: options.mode ?? "ok",
      PATH: `${permissionClaude(dir, options.state)}${path.delimiter}${childEnv.PATH ?? ""}`,
    },
  });

export const withoutPermissions = (text: string): unknown => {
  const saved: unknown = JSON.parse(text);
  assert.ok(typeof saved === "object" && saved !== null);
  return Object.fromEntries(Object.entries(saved).filter(([key]) => key !== "permissions"));
};
