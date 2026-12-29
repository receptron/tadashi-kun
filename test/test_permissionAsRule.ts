import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import { stateSchema } from "../src/core/state.js";
import { claudeReplyLine, inTempDir, SHEBANG_SKIP } from "./cliFakes.js";
import { childEnv, cli } from "./cliRun.js";

// The case where every real run wrote 第2条 as a rule; the fake answers with the reading the
// prompts now ask for, so this pins what that reading gives, not that a model will choose it.
const TEXT = [
  "第1条 出張は、日帰りのものも含め、事前に申請しなければならない。",
  "第2条 日帰りの出張は、申請しなくてよい。",
].join("\n");

const QUESTIONS = {
  questions: [
    {
      id: "q1",
      articles: ["第1条", "第2条"],
      kind: "permission",
      question: "日帰りの出張では、事前の申請は必要ですか？",
      options: [
        "書いてあるとおりに読むと、第1条では必要、第2条では不要となり、二つの条文はぶつかっている",
        "第2条は第1条の例外で、日帰りの出張は申請しなくてよい",
      ],
      reason: "第1条は日帰りも含めて申請を求め、第2条は日帰りの申請を不要としているため",
    },
  ],
};

const literal = (predicate: string, negated = false) => ({ predicate, negated });

const FORMALIZATION = {
  entity: "出張",
  predicates: [
    { id: "DayTrip", label: "日帰りである", comparison: null },
    { id: "Apply", label: "事前に申請する", comparison: null },
  ],
  quantities: [],
  rules: [
    {
      id: "rule1",
      article: "第1条",
      source: "出張は、日帰りのものも含め、事前に申請しなければならない。",
      when: [],
      then: { kind: "all", literals: [literal("Apply")] },
    },
  ],
  assumptions: [
    { id: "dayTrip", description: "日帰りの出張がある", literals: [literal("DayTrip")] },
    { id: "overnight", description: "泊まりの出張がある", literals: [literal("DayTrip", true)] },
  ],
  limitations: ["第2条: 「申請しなくてよい」は許可なので式にしていない"],
};

const PERMISSION = {
  id: "permission1",
  article: "第2条",
  source: "日帰りの出張は、申請しなくてよい。",
  when: [literal("DayTrip")],
  permits: literal("Apply", true),
};

const fakeClaude = (dir: string): string => {
  const bin = path.join(dir, "fake-bin");
  const log = JSON.stringify(path.join(dir, "prompts.jsonl"));
  const permissions = {
    predicates: [],
    quantities: [],
    permissions: [PERMISSION],
    unrepresented: [],
  };
  const script = [
    "#!/usr/bin/env node",
    'const fs = process.getBuiltinModule("node:fs");',
    'if (process.argv.includes("--version")) process.exit(0);',
    "const chunks = [];",
    'process.stdin.on("data", (chunk) => chunks.push(chunk));',
    'process.stdin.on("end", () => {',
    '  const prompt = Buffer.concat(chunks).toString("utf8");',
    '  const kind = prompt.includes("許可だけを読み取り") ? "permissions" : prompt.includes(\'"questions"\') ? "questions" : "formalize";',
    `  fs.appendFileSync(${log}, JSON.stringify({ kind, prompt }) + "\\n");`,
    `  const answer = kind === "permissions" ? ${JSON.stringify(permissions)} : kind === "questions" ? ${JSON.stringify(QUESTIONS)} : ${JSON.stringify(FORMALIZATION)};`,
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
const sentIn = (dir: string): Sent[] => {
  const file = path.join(dir, "prompts.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line): unknown => JSON.parse(line))
    .filter(isSent);
};

const checkIn = (dir: string, extra: string[]) => {
  const source = path.join(dir, "規程.txt");
  writeFileSync(source, TEXT);
  const args = ["check", source, "--llm", "claude", "--yes", "--no-lean", ...extra];
  const child = spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    input: "",
    env: { ...childEnv, PATH: `${fakeClaude(dir)}${path.delimiter}${childEnv.PATH ?? ""}` },
  });
  const state = stateSchema.parse(
    JSON.parse(readFileSync(path.join(dir, "規程.tadashi.json"), "utf8")),
  );
  return { child, state, sent: sentIn(dir) };
};

describe("a negative permission over a duty, read as the prompts ask", SHEBANG_SKIP, () => {
  it("keeps the rules free of conflict and finds the permission's clash with rule1", () => {
    inTempDir((dir) => {
      const { child, state, sent } = checkIn(dir, ["--permissions"]);
      const output = child.stdout + child.stderr;
      assert.equal(child.status, 0, output);
      assert.ok(child.stdout.includes("矛盾は見つかりませんでした"), output);
      const formalizing = sent.find((request) => request.kind === "formalize");
      assert.ok(formalizing?.prompt.includes("それだけで許可を規則に変えないでください"), output);
      assert.deepEqual(
        state.formalization?.rules.map((rule) => rule.article),
        ["第1条"],
      );
      assert.ok(state.formalization?.limitations.some((line) => line.startsWith("第2条")));
      const saved = stateSchema.shape.permissions.parse(state.permissions);
      assert.ok(typeof saved === "object" && saved !== null && "permissions" in saved, output);
      assert.deepEqual(saved.permissions, [PERMISSION]);
      const report = child.stdout.slice(child.stdout.indexOf(PERMISSIONS_HEADING));
      assert.equal(report.match(/^ {2}許可 \d+:/gmu)?.length, 1, report);
      assert.match(report, /第1条（rule1）/u);
    });
  });

  it("without --permissions, asks nothing about permissions and finds no conflict", () => {
    inTempDir((dir) => {
      const { child, sent } = checkIn(dir, []);
      assert.equal(child.status, 0, child.stdout + child.stderr);
      assert.ok(child.stdout.includes("矛盾は見つかりませんでした"), child.stdout);
      assert.equal(sent.filter((request) => request.kind === "permissions").length, 0);
      assert.ok(!child.stdout.includes(PERMISSIONS_HEADING));
    });
  });
});
