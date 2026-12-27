import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { splitArticles } from "../src/core/articles.js";
import { rememberTranslations } from "../src/core/exampleCache.js";
import { parseExamples } from "../src/core/examples.js";
import { lineMarks } from "../src/core/lineMarks.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { stateSchema } from "../src/core/state.js";
import { SENT_UNHIDDEN_NOTICE } from "../src/core/secrets.js";
import { EXAMPLES_SEND_QUESTION } from "../src/node/exampleWiring.js";
import { LEAN_OUT_CLASH } from "../src/node/leanRunner.js";
import {
  calledIn,
  claudeReplyLine,
  envWith,
  inTempDir,
  markingClaude,
  SHEBANG_SKIP,
} from "./cliFakes.js";
import { childEnv, cli } from "./cliRun.js";

const examplesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "examples");
const CLEAN = "出張規程-修正版";
const CONFLICTING = "出張規程";

const DAY_TRIP_PAID = "日帰りの出張 → 旅費が出る";
const OVERNIGHT_UNAPPROVED = "泊まりの出張で承認がない → 旅費は出ない";
const OVERNIGHT_PAID = "泊まりの出張 → 旅費が出る";

const literal = (predicate: string, negated = false) => ({ predicate, negated });
const READINGS: Record<string, { premise: unknown[]; expected: unknown[] }> = {
  日帰りの出張: { premise: [literal("DayTrip")], expected: [literal("Paid")] },
  泊まりの出張で承認がない: {
    premise: [literal("DayTrip", true), literal("Approved", true)],
    expected: [literal("Paid", true)],
  },
  泊まりの出張: { premise: [literal("DayTrip", true)], expected: [literal("Paid")] },
  承認された出張: { premise: [literal("Approved")], expected: [literal("Applied")] },
};

type LinkOnCall = { link: string; target: string };

// Answers each example in the prompt by its scene, and counts how many times it was called.
const readingClaude = (dir: string, linkOnCall?: LinkOnCall): string => {
  const bin = path.join(dir, "fake-bin");
  const script = [
    "#!/usr/bin/env node",
    'const fs = process.getBuiltinModule("node:fs");',
    'if (process.argv.includes("--version")) process.exit(0);',
    `const readings = ${JSON.stringify(READINGS)};`,
    "const chunks = [];",
    'process.stdin.on("data", (chunk) => chunks.push(chunk));',
    'process.stdin.on("end", () => {',
    `  fs.appendFileSync(${JSON.stringify(path.join(dir, "calls"))}, "x");`,
    ...(linkOnCall === undefined
      ? []
      : [
          `  fs.symlinkSync(${JSON.stringify(linkOnCall.target)}, ${JSON.stringify(linkOnCall.link)});`,
        ]),
    '  const prompt = Buffer.concat(chunks).toString("utf8");',
    "  const examples = [...prompt.matchAll(/### (e\\d+)\\n場面: (.*)/gu)].map(([, id, scene]) => {",
    "    const reading = readings[scene.trim()];",
    "    return {",
    "      id,",
    "      premise: reading.premise,",
    "      expected: reading.expected.map((literal, index) => ({ index, literal })),",
    "      unsupported: [],",
    "    };",
    "  });",
    `  ${claudeReplyLine("{ examples }")}`,
    "});",
  ].join("\n");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

type Setup = { dir: string; source: string; state: string; examples: string };

const setUp = (dir: string, name: string, lines: string[]): Setup => {
  const source = path.join(dir, `${name}.txt`);
  const state = path.join(dir, `${name}.tadashi.json`);
  copyFileSync(path.join(examplesDir, `${name}.txt`), source);
  // The bundled readings are dropped, so each test decides which readings are saved.
  const { exampleCache: __bundled, ...saved } = stateSchema.parse(
    JSON.parse(readFileSync(path.join(examplesDir, `${name}.tadashi.json`), "utf8")),
  );
  writeFileSync(state, JSON.stringify(saved));
  const examples = path.join(dir, "例.txt");
  writeFileSync(examples, `# 出張の例\n${lines.join("\n")}\n`);
  return { dir, source, state, examples };
};

const check = (setup: Setup, env: NodeJS.ProcessEnv, extra: string[], input = "y\ny\n") =>
  spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      cli,
      "check",
      setup.source,
      "--no-lean",
      "--examples",
      setup.examples,
      ...extra,
    ],
    { encoding: "utf8", env, input },
  );

const calls = (dir: string): number =>
  existsSync(path.join(dir, "calls")) ? readFileSync(path.join(dir, "calls"), "utf8").length : 0;

const savedCache = (state: string) =>
  stateSchema.parse(JSON.parse(readFileSync(state, "utf8"))).exampleCache;

describe("check --examples", SHEBANG_SKIP, () => {
  it("checks the examples, keeps their readings, and reuses them without the model", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [DAY_TRIP_PAID, OVERNIGHT_UNAPPROVED]);
      const env = envWith(readingClaude(dir));
      const first = check(setup, env, ["--llm", "claude"]);
      assert.equal(first.status, 0, first.stdout + first.stderr);
      assert.match(first.stdout, /合格 2行目: 日帰りの出張 → 旅費が出る/u);
      assert.match(first.stdout, /利用者の例: 2 件のうち、合格 2 件、不合格 0 件/u);
      assert.equal(calls(dir), 1);
      assert.equal(savedCache(setup.state)?.entries.length, 2);
      const again = check(setup, childEnv, ["--no-llm"], "");
      assert.equal(again.status, 0, again.stdout + again.stderr);
      assert.match(again.stdout, /保存した読み方/u);
      assert.equal(calls(dir), 1);
    }));

  it("keeps the saved permissions when it saves the readings", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [DAY_TRIP_PAID]);
      const seeded = { version: 1, basisDigest: "seeded", predicates: [], permissions: [] };
      const saved: unknown = JSON.parse(readFileSync(setup.state, "utf8"));
      assert.ok(typeof saved === "object" && saved !== null);
      writeFileSync(setup.state, JSON.stringify({ ...saved, permissions: seeded }));
      const result = check(setup, envWith(readingClaude(dir)), ["--llm", "claude"]);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const after = stateSchema.parse(JSON.parse(readFileSync(setup.state, "utf8")));
      assert.equal(after.exampleCache?.entries.length, 1);
      assert.deepEqual(after.permissions, seeded);
    }));

  it("ends with 3 for an example the rules do not give, and keeps its reading", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [OVERNIGHT_PAID]);
      const result = check(setup, envWith(readingClaude(dir)), ["--llm", "claude"]);
      assert.equal(result.status, 3, result.stdout + result.stderr);
      assert.match(result.stdout, /不合格 2行目: 泊まりの出張 → 旅費が出る/u);
      assert.equal(savedCache(setup.state)?.entries.length, 1);
    }));

  it("ends with 1 when the document itself has a conflict, even if an example fails", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CONFLICTING, [OVERNIGHT_PAID]);
      const result = check(setup, envWith(readingClaude(dir)), ["--llm", "claude"]);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stdout, /不合格 2行目/u);
      assert.equal(savedCache(setup.state)?.entries.length, 1);
    }));
});

describe("check --examples when Lean does not pass", SHEBANG_SKIP, () => {
  it("ends with 2 and keeps no new reading", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [DAY_TRIP_PAID]);
      const before = readFileSync(setup.state, "utf8");
      const result = spawnSync(
        process.execPath,
        [
          ...["--import", "tsx", cli, "check", setup.source, "--examples", setup.examples],
          ...["--llm", "claude", "--yes", "--lean", process.execPath],
        ],
        { encoding: "utf8", env: envWith(readingClaude(dir)) },
      );
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.equal(calls(dir), 1);
      assert.equal(readFileSync(setup.state, "utf8"), before);
    }));
});

describe("check --examples stops before sending", SHEBANG_SKIP, () => {
  it("sends nothing and saves nothing when the reader declines to send the examples", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [DAY_TRIP_PAID]);
      const before = readFileSync(setup.state, "utf8");
      const result = check(setup, envWith(readingClaude(dir)), ["--llm", "claude"], "n\n");
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.equal(calls(dir), 0);
      assert.equal(readFileSync(setup.state, "utf8"), before);
      assert.match(result.stdout, /利用者の例をすべて確かめることはできませんでした/u);
    }));

  it("ends with 2 and leaves the save alone when --no-llm meets an unread example", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [DAY_TRIP_PAID]);
      const before = readFileSync(setup.state, "utf8");
      const result = check(setup, childEnv, ["--no-llm"], "");
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.match(result.stdout, /例\.txt 2行目: 今の述語で使える例の読み方が保存されていません/u);
      assert.equal(readFileSync(setup.state, "utf8"), before);
    }));

  it("refuses a mistake in the examples file before anything is sent", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, ["矢印のない行"]);
      const env = envWith(markingClaude(dir));
      const result = check(setup, env, ["--llm", "claude"]);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /2行目: 「→」をちょうど一つ書いてください/u);
      assert.equal(existsSync(calledIn(dir)), false);
    }));

  it("is refused by commands other than check", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [DAY_TRIP_PAID]);
      const result = spawnSync(
        process.execPath,
        ["--import", "tsx", cli, "verify", setup.source, "--examples", setup.examples],
        { encoding: "utf8", env: childEnv },
      );
      assert.equal(result.status, 2);
      assert.match(result.stderr, /--examples は check でだけ使えます/u);
    }));

  it("refuses a Lean output file that is the examples file", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [DAY_TRIP_PAID]);
      const before = readFileSync(setup.examples, "utf8");
      const result = check(setup, childEnv, ["--no-llm", "--lean-out", setup.examples], "");
      assert.equal(result.status, 2);
      assert.ok(result.stderr.includes(LEAN_OUT_CLASH), result.stderr);
      assert.equal(readFileSync(setup.examples, "utf8"), before);
    }));
});

const runCli = (args: string[], env: NodeJS.ProcessEnv, input = "") =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], { encoding: "utf8", env, input });

describe("check --examples guards", SHEBANG_SKIP, () => {
  it("refuses --examples on rewrite before the agent is called", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [DAY_TRIP_PAID]);
      const before = readFileSync(setup.state, "utf8");
      const args = ["rewrite", setup.source, "--llm", "claude", "--yes"];
      const result = runCli([...args, "--examples", setup.examples], envWith(markingClaude(dir)));
      assert.equal(result.status, 2);
      assert.match(result.stderr, /--examples は check でだけ使えます/u);
      assert.equal(existsSync(calledIn(dir)), false);
      assert.equal(readFileSync(setup.state, "utf8"), before);
    }));

  it("warns that a hidden part is sent as written before asking to send the examples", () =>
    inTempDir((dir) => {
      const secret = "dummy-secret-value";
      const setup = setUp(dir, CLEAN, [`${secret} → 旅費が出る`]);
      const env = { ...envWith(readingClaude(dir)), ANTHROPIC_API_KEY: secret };
      const result = check(setup, env, ["--llm", "claude"], "n\n");
      assert.equal(result.status, 2, result.stdout + result.stderr);
      const notice = result.stdout.indexOf(SENT_UNHIDDEN_NOTICE);
      assert.ok(notice >= 0, result.stdout);
      assert.ok(notice < result.stdout.indexOf(EXAMPLES_SEND_QUESTION), result.stdout);
      assert.ok(!result.stdout.includes(secret), result.stdout);
      assert.equal(calls(dir), 0);
    }));

  it("refuses a Lean output link to the examples file made while the examples are read", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [DAY_TRIP_PAID]);
      const link = path.join(dir, "proof.lean");
      const before = readFileSync(setup.examples, "utf8");
      const env = envWith(readingClaude(dir, { link, target: setup.examples }));
      const args = ["check", setup.source, "--llm", "claude", "--examples", setup.examples];
      const result = runCli(
        [...args, "--lean", process.execPath, "--lean-out", link],
        env,
        "y\ny\n",
      );
      assert.equal(calls(dir), 1);
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.ok(result.stderr.includes(LEAN_OUT_CLASH), result.stderr);
      assert.equal(readFileSync(setup.examples, "utf8"), before);
    }));

  it("guards the text beside the answers file named on the command line", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [DAY_TRIP_PAID]);
      const before = readFileSync(setup.source, "utf8");
      const args = ["check", setup.state, "--no-llm", "--examples", setup.examples];
      const result = runCli([...args, "--lean-out", setup.source], childEnv);
      assert.equal(result.status, 2);
      assert.ok(result.stderr.includes(LEAN_OUT_CLASH), result.stderr);
      assert.equal(readFileSync(setup.source, "utf8"), before);
    }));
});

const APPROVED_APPLIED = "承認された出張 → 申請されている";
const APPROVED_READING = { premise: [literal("Approved")], expected: [literal("Applied")] };

// The saved work of the corrected rules with the approval example's reading kept, then 第2条
// (承認は申請された出張だけ) removed, which leaves the other rules to recheck without a model.
const savedWithReading = (setup: Setup, keepReading: boolean): string => {
  const text = readFileSync(setup.source, "utf8");
  const saved = stateSchema.parse(JSON.parse(readFileSync(setup.state, "utf8")));
  const [example] = parseExamples(readFileSync(setup.examples, "utf8")).examples;
  assert.ok(example !== undefined && saved.formalization !== null);
  const translated = keepReading ? [{ source: example, formula: APPROVED_READING }] : [];
  const state = {
    ...saved,
    sourceDigest: sourceDigest(text),
    lines: lineMarks(splitArticles(text)),
    exampleCache: rememberTranslations(undefined, saved.formalization, translated),
  };
  writeFileSync(setup.state, JSON.stringify(state));
  const without2 = text.split("\n").filter((line) => !line.startsWith("第2条"));
  writeFileSync(setup.source, without2.join("\n"));
  return JSON.stringify(state);
};

describe("check --examples on a changed text", SHEBANG_SKIP, () => {
  it("checks the examples against the rechecked rules and saves both", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [APPROVED_APPLIED]);
      savedWithReading(setup, true);
      const result = check(setup, childEnv, ["--no-llm", "--yes"], "");
      assert.equal(result.status, 3, result.stdout + result.stderr);
      assert.match(result.stdout, /確かめ直すのは次の 0 行です/u);
      assert.match(result.stdout, /不合格 2行目: 承認された出張 → 申請されている/u);
      const saved = stateSchema.parse(JSON.parse(readFileSync(setup.state, "utf8")));
      assert.equal(saved.sourceDigest, sourceDigest(readFileSync(setup.source, "utf8")));
      assert.equal(saved.exampleCache?.entries.length, 1);
    }));

  it("keeps the readings it made while rechecking", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [APPROVED_APPLIED]);
      savedWithReading(setup, false);
      const result = check(setup, envWith(readingClaude(dir)), ["--llm", "claude", "--yes"], "");
      assert.equal(result.status, 3, result.stdout + result.stderr);
      assert.equal(calls(dir), 1);
      assert.equal(savedCache(setup.state)?.entries.length, 1);
    }));

  it("keeps the old save when an example cannot be read", () =>
    inTempDir((dir) => {
      const setup = setUp(dir, CLEAN, [APPROVED_APPLIED]);
      const before = savedWithReading(setup, false);
      const result = check(setup, childEnv, ["--no-llm", "--yes"], "");
      assert.equal(result.status, 2, result.stdout + result.stderr);
      assert.match(result.stdout, /答えのファイルは書き換えていません/u);
      assert.equal(readFileSync(setup.state, "utf8"), before);
    }));
});

describe("the bundled examples file", () => {
  const bundled = (dir: string, name: string) => {
    ["txt", "tadashi.json"].forEach((extension) =>
      copyFileSync(
        path.join(examplesDir, `${name}.${extension}`),
        path.join(dir, `${name}.${extension}`),
      ),
    );
    const examples = path.join(examplesDir, "出張規程.例.txt");
    return spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        cli,
        "check",
        path.join(dir, `${name}.txt`),
        "--no-llm",
        "--no-lean",
      ].concat(["--examples", examples]),
      { encoding: "utf8", env: childEnv },
    );
  };

  it("passes on the corrected rules with the saved readings alone", () =>
    inTempDir((dir) => {
      const result = bundled(dir, CLEAN);
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /利用者の例: 3 件のうち、合格 3 件、不合格 0 件/u);
    }));

  it("shows a day trip cannot happen under the rules with the conflict", () =>
    inTempDir((dir) => {
      const result = bundled(dir, CONFLICTING);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(
        result.stdout,
        /不合格 2行目: 日帰りの出張 → 旅費が出る\n {2}この場面は、今の規則のもとでは起こりません/u,
      );
    }));
});
