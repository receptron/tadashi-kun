import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import {
  READINGS_SEND_QUESTION,
  READINGS_UNUSED_LINE,
  SPLITS_WARNING_HEADING,
} from "../src/core/readingQuestions.js";
import { stateSchema } from "../src/core/state.js";
import { claudeReplyLine, envWith, inTempDir, markingClaude, SHEBANG_SKIP } from "./cliFakes.js";
import { childEnv, cli, runCli } from "./cliRun.js";
import { copied, examplesDir, NAME } from "./readBackCliFakes.js";

const check = (source: string, env: NodeJS.ProcessEnv, ...options: string[]) =>
  spawnSync(
    process.execPath,
    ["--import", "tsx", cli, "check", source, "--no-lean", "--yes", ...options],
    { encoding: "utf8", env },
  );

// Sending, the first reading, the comparison, the second option, then the formula made again.
const INTERACTIVE = ["y", "y", "y", "2", "y", "y", "y", "y"].join("\n");

const EXAMPLE: unknown = JSON.parse(
  readFileSync(path.join(examplesDir, `${NAME}.tadashi.json`), "utf8"),
);

// Whether the first rule's first conclusion is negated: the one the wavering claude flips.
const polarityOf = (state: unknown): boolean | undefined =>
  stateSchema.parse(state).formalization?.rules[0]?.then.literals[0]?.negated;

// A claude that asks nothing and, on every second formula request, reads the first rule the other way.
const wavering = (dir: string): string => {
  const bin = path.join(dir, "fake-bin");
  const state: unknown = JSON.parse(
    readFileSync(path.join(examplesDir, `${NAME}.tadashi.json`), "utf8"),
  );
  assert.ok(typeof state === "object" && state !== null && "formalization" in state);
  const counter = path.join(dir, "count");
  const script = [
    "#!/usr/bin/env node",
    'const fs = process.getBuiltinModule("node:fs");',
    'if (process.argv.includes("--version")) process.exit(0);',
    "const chunks = [];",
    'process.stdin.on("data", (chunk) => chunks.push(chunk));',
    'process.stdin.on("end", () => {',
    '  const prompt = Buffer.concat(chunks).toString("utf8");',
    `  const formula = ${JSON.stringify(state.formalization)};`,
    `  const count = fs.existsSync(${JSON.stringify(counter)}) ? Number(fs.readFileSync(${JSON.stringify(counter)}, "utf8")) : 0;`,
    "  if (!prompt.includes('\"questions\"')) {",
    `    fs.writeFileSync(${JSON.stringify(counter)}, String(count + 1));`,
    "    if (count % 2 === 1) formula.rules[0].then.literals[0].negated = !formula.rules[0].then.literals[0].negated;",
    "  }",
    "  const answer = prompt.includes('\"questions\"') ? { questions: [] } : formula;",
    `  ${claudeReplyLine("answer")}`,
    "});",
  ].join("\n");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

describe("--readings on the command line", () => {
  it("is refused outside check and formalize before anything is read", () => {
    const result = runCli("verify", "どこにもない.txt", "--readings", "3");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--readings は check と formalize でだけ使えます/);
  });

  it("is refused when given twice, before anything is read", () => {
    [
      ["--readings", "2", "--readings", "3"],
      ["--readings", "9", "--readings", "2"],
    ].forEach((options) => {
      const result = runCli("check", "どこにもない.txt", "--no-llm", ...options);
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /--readings は一度だけ指定できます/);
      assert.doesNotMatch(result.stderr, /どこにもない/);
    });
  });

  it("is refused for a count out of range or without a count", () => {
    const outOfRange = runCli("check", "どこにもない.txt", "--readings", "9");
    assert.equal(outOfRange.status, 2);
    assert.match(outOfRange.stderr, /回数を 2 から 4 までの数で/);
    const missing = runCli("check", "どこにもない.txt", "--readings");
    assert.equal(missing.status, 2);
    assert.match(missing.stderr, /--readings のあとに値を書いてください（例: --readings 3）/);
  });

  it("says nothing was compared when the saved formulas are used", () => {
    inTempDir((dir) => {
      const source = copied(dir);
      const plain = check(source, childEnv, "--no-llm");
      const result = check(source, childEnv, "--no-llm", "--readings", "3");
      assert.equal(result.status, plain.status, result.stderr);
      assert.ok(result.stdout.includes(READINGS_UNUSED_LINE));
      assert.equal(result.stdout.replace(`${READINGS_UNUSED_LINE}\n`, ""), plain.stdout);
    });
  });
});

describe("--readings on the command line, comparing", () => {
  it("with --yes uses the first reading and warns about the split", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const source = path.join(dir, `${NAME}.txt`);
      copyFileSync(path.join(examplesDir, `${NAME}.txt`), source);
      const env = envWith(wavering(dir));
      const result = check(source, env, "--llm", "claude", "--readings", "2");
      assert.ok(result.stdout.includes(SPLITS_WARNING_HEADING), result.stdout + result.stderr);
      assert.ok(!result.stdout.includes(READINGS_SEND_QUESTION), result.stdout);
      assert.match(result.stdout, /警告として出します/);
      const saved: unknown = JSON.parse(
        readFileSync(path.join(dir, `${NAME}.tadashi.json`), "utf8"),
      );
      assert.ok(typeof saved === "object" && saved !== null && "answers" in saved);
      assert.deepEqual(saved.answers, []);
      assert.deepEqual(polarityOf(saved), polarityOf(EXAMPLE));
      assert.equal(readFileSync(path.join(dir, "count"), "utf8"), "2");
    });
  });

  it("with --yes and an agent chosen automatically, sends nothing", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const source = path.join(dir, `${NAME}.txt`);
      copyFileSync(path.join(examplesDir, `${NAME}.txt`), source);
      const bin = markingClaude(dir);
      const node = path.join(bin, "node");
      if (!existsSync(node)) symlinkSync(process.execPath, node);
      const result = spawnSync(
        process.execPath,
        ["--import", "tsx", cli, "formalize", source, "--yes", "--readings", "2"],
        { encoding: "utf8", env: { ...envWith(bin), PATH: bin } },
      );
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /--yes のため、手元で動く claude/);
      assert.equal(existsSync(path.join(dir, "called")), false);
    });
  });
});

describe("--readings on the command line, answered", () => {
  it("asks, saves the chosen second reading and makes the formula again", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const source = path.join(dir, `${NAME}.txt`);
      copyFileSync(path.join(examplesDir, `${NAME}.txt`), source);
      const result = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          cli,
          "check",
          source,
          "--no-lean",
          "--llm",
          "claude",
          "--readings",
          "2",
        ],
        { encoding: "utf8", env: envWith(wavering(dir)), input: INTERACTIVE },
      );
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.ok(result.stdout.includes(READINGS_SEND_QUESTION), result.stdout);
      assert.ok(!result.stdout.includes(SPLITS_WARNING_HEADING), result.stdout);
      const saved = stateSchema.parse(
        JSON.parse(readFileSync(path.join(dir, `${NAME}.tadashi.json`), "utf8")),
      );
      assert.deepEqual(
        saved.answers.map((answer) => [answer.articles, answer.answer]),
        [
          [
            ["第1条"],
            "出張について「日帰りである」が成り立たないならば、「事前に申請されている」が成り立たない。",
          ],
        ],
      );
      // The fake model's third reply turns back to the first reading.
      assert.match(result.stdout, /読み直した式は、第1条で選んだ読み方と合いません/);
      // First reading, the other reading, then the formula made again with the answer.
      assert.equal(readFileSync(path.join(dir, "count"), "utf8"), "3");
    });
  });
});
