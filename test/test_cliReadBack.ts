import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { splitArticles } from "../src/core/articles.js";
import { lineMarks } from "../src/core/lineMarks.js";
import { READ_BACK_HEADING } from "../src/core/readBackReport.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { calledIn, claudeReplyLine, envWith, inTempDir, SHEBANG_SKIP } from "./cliFakes.js";
import { childEnv, cli, runCli } from "./cliRun.js";

const examplesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "examples");
const NAME = "出張規程-修正版";

// The bundled state does not record which text and lines it was made from; a real run would have.
const copied = (dir: string): string => {
  const source = path.join(dir, `${NAME}.txt`);
  copyFileSync(path.join(examplesDir, `${NAME}.txt`), source);
  const state: unknown = JSON.parse(
    readFileSync(path.join(examplesDir, `${NAME}.tadashi.json`), "utf8"),
  );
  assert.ok(typeof state === "object" && state !== null);
  const text = readFileSync(source, "utf8");
  const withDigest = {
    ...state,
    sourceDigest: sourceDigest(text),
    lines: lineMarks(splitArticles(text)),
  };
  writeFileSync(path.join(dir, `${NAME}.tadashi.json`), JSON.stringify(withDigest));
  return source;
};

// A claude that marks it was called and answers the first line as different, or fails.
const answeringClaude = (dir: string, fails: boolean): string => {
  const bin = path.join(dir, "fake-bin");
  const reply = '{ results: [{ number: 1, verdict: "different", note: "試しの違い" }] }';
  const script = [
    "#!/usr/bin/env node",
    'const fs = process.getBuiltinModule("node:fs");',
    'if (process.argv.includes("--version")) process.exit(0);',
    'process.stdin.on("data", () => undefined);',
    'process.stdin.on("end", () => {',
    `  fs.writeFileSync(${JSON.stringify(calledIn(dir))}, "");`,
    fails ? "  process.exit(3);" : `  ${claudeReplyLine(reply)}`,
    "});",
  ].join("\n");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

// A claude that asks nothing, answers with the bundled formulas, and reads back the first line as different.
const formalizingClaude = (dir: string): string => {
  const bin = path.join(dir, "fake-bin");
  const state: unknown = JSON.parse(
    readFileSync(path.join(examplesDir, `${NAME}.tadashi.json`), "utf8"),
  );
  assert.ok(typeof state === "object" && state !== null && "formalization" in state);
  const readBack =
    '{ results: [{ number: 1, verdict: "different", note: "新しく作った式の違い" }] }';
  const script = [
    "#!/usr/bin/env node",
    'if (process.argv.includes("--version")) process.exit(0);',
    "const chunks = [];",
    'process.stdin.on("data", (chunk) => chunks.push(chunk));',
    'process.stdin.on("end", () => {',
    '  const prompt = Buffer.concat(chunks).toString("utf8");',
    `  const answer = prompt.includes('"readings"') ? ${readBack} : prompt.includes('"questions"') ? { questions: [] } : ${JSON.stringify(state.formalization)};`,
    `  ${claudeReplyLine("answer")}`,
    "});",
  ].join("\n");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

const check = (source: string, env: NodeJS.ProcessEnv, ...options: string[]) =>
  spawnSync(
    process.execPath,
    ["--import", "tsx", cli, "check", source, "--no-lean", "--yes", ...options],
    { encoding: "utf8", env },
  );

describe("check --read-back", () => {
  it("is refused outside check before anything is read", () => {
    const result = runCli("verify", "どこにもない.txt", "--read-back");
    assert.equal(result.status, 2);
    assert.match(result.stderr, /--read-back は check でだけ使えます/);
  });

  it("with --no-llm keeps the result and says nothing was compared", () => {
    inTempDir((dir) => {
      const result = check(copied(dir), childEnv, "--no-llm", "--read-back");
      assert.equal(result.status, 0, result.stderr);
      assert.match(
        result.stdout,
        new RegExp(`${READ_BACK_HEADING.replace(/[()（）.]/g, ".")}\\n  --no-llm のため`),
      );
    });
  });

  it(
    "sends after the result, shows the difference, and keeps the exit code and the save",
    SHEBANG_SKIP,
    () => {
      inTempDir((dir) => {
        const saved = path.join(dir, `${NAME}.tadashi.json`);
        const env = envWith(answeringClaude(dir, false));
        const source = copied(dir);
        const plain = check(source, env, "--llm", "claude");
        const before = readFileSync(saved, "utf8");
        assert.equal(existsSync(calledIn(dir)), false);
        const result = check(source, env, "--llm", "claude", "--read-back");
        assert.equal(result.status, plain.status, result.stderr);
        assert.equal(existsSync(calledIn(dir)), true);
        assert.equal(readFileSync(saved, "utf8"), before);
        assert.ok(result.stdout.indexOf("結果:") < result.stdout.indexOf(READ_BACK_HEADING));
        assert.match(result.stdout, /\n {4}違い: 試しの違い\n/);
      });
    },
  );
});

describe("check --read-back on each way to a result", () => {
  it("also reads back formulas made in the same run", SHEBANG_SKIP, () => {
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
          "--yes",
          "--llm",
          "claude",
          "--read-back",
        ],
        { encoding: "utf8", env: envWith(formalizingClaude(dir)) },
      );
      assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
      assert.ok(existsSync(path.join(dir, `${NAME}.tadashi.json`)));
      assert.match(result.stdout, /\n {4}違い: 新しく作った式の違い\n/);
    });
  });

  it("also reads back after the text changed since the save", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const source = copied(dir);
      const lines = readFileSync(source, "utf8").split("\n");
      writeFileSync(source, lines.filter((line) => !line.startsWith("第2条")).join("\n"));
      const result = check(
        source,
        envWith(answeringClaude(dir, false)),
        "--llm",
        "claude",
        "--read-back",
      );
      assert.notEqual(result.status, 2, result.stderr);
      assert.match(result.stdout, /\n {4}違い: 試しの違い\n/);
    });
  });

  it("keeps the exit code when the model fails", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const env = envWith(answeringClaude(dir, true));
      const result = check(copied(dir), env, "--llm", "claude", "--read-back");
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /読み戻しを確かめきれませんでした: /);
    });
  });
});
