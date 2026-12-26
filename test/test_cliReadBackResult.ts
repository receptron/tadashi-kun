import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { READ_BACK_HEADING } from "../src/core/readBackReport.js";
import { READ_BACK_SEND_QUESTION } from "../src/node/readBackStep.js";
import { calledIn, envWith, inTempDir, markingClaude, SHEBANG_SKIP } from "./cliFakes.js";
import { cli } from "./cliRun.js";
import { answeringClaude, copied } from "./readBackCliFakes.js";

const NOTICE = "言語モデルには、手元で動く claude（Claude Code）を使います（自動で選びました）";

const run = (env: NodeJS.ProcessEnv, input: string, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, "check", ...args, "--no-lean"], {
    encoding: "utf8",
    env,
    input,
  });

describe("check --read-back with a local agent chosen automatically", () => {
  it("stops before sending with --yes, and keeps the result", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const env = envWith(markingClaude(dir));
      const source = copied(dir);
      const plain = run(env, "", source, "--yes");
      const result = run(env, "", source, "--yes", "--read-back");
      assert.equal(result.status, plain.status, result.stderr);
      assert.ok(result.stdout.startsWith(plain.stdout));
      assert.match(result.stdout, /読み戻しを確かめきれませんでした: --yes のため/);
      assert.equal(existsSync(calledIn(dir)), false);
    });
  });

  it("names the agent before asking, and sends nothing when told no", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const result = run(envWith(markingClaude(dir)), "n\n", copied(dir), "--read-back");
      assert.equal(result.status, 0, result.stderr);
      const output = `${result.stdout}${result.stderr}`;
      assert.ok(output.includes(NOTICE));
      assert.ok(output.indexOf(NOTICE) < output.indexOf(READ_BACK_SEND_QUESTION));
      assert.match(result.stdout, /送らなかったので、読み戻しは比べていません。/);
      assert.equal(existsSync(calledIn(dir)), false);
    });
  });
});

// The same saved work checked with and without --read-back: only lines are added at the end.
const compared = (dir: string, source: string, ...options: string[]) => {
  const env = envWith(answeringClaude(dir, false));
  const saved = source.replace(/\.txt$/u, ".tadashi.json");
  // The first run may save what it read (an example's reading); the second is the plain result.
  run(env, "", source, "--yes", "--llm", "claude", ...options);
  const plain = run(env, "", source, "--yes", "--llm", "claude", ...options);
  const before = readFileSync(saved, "utf8");
  const result = run(env, "", source, "--yes", "--llm", "claude", "--read-back", ...options);
  assert.equal(result.status, plain.status, result.stderr);
  assert.ok(result.stdout.startsWith(plain.stdout));
  assert.ok(result.stdout.slice(plain.stdout.length).includes(READ_BACK_HEADING));
  assert.equal(readFileSync(saved, "utf8"), before);
  return result.status;
};

describe("check --read-back keeps every result", () => {
  it("with a conflict", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      assert.equal(compared(dir, copied(dir, "出張規程")), 1);
    });
  });

  it("with an example the rules do not follow", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const examples = path.join(dir, "例.txt");
      writeFileSync(examples, "日帰りの出張 → 旅費は出ない\n");
      assert.equal(compared(dir, copied(dir), "--examples", examples), 3);
    });
  });
});
