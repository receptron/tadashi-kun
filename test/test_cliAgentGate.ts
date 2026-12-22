import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { SEND_ARTICLES_QUESTION } from "../src/core/articleList.js";
import {
  assertInOrder,
  calledIn,
  envWith,
  inTempDir,
  markingClaude,
  SHEBANG_SKIP,
} from "./cliFakes.js";
import { cli, ENOUGH_REPLIES } from "./cliRun.js";
import { examplePath } from "./helpers.js";

const NOTICE = "言語モデルには、手元で動く claude（Claude Code）を使います（自動で選びました）";
const REFUSED = "--yes のため、手元で動く claude（Claude Code）に条文を渡す前に止めました";

const run = (dir: string, input: string, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    env: envWith(markingClaude(dir)),
    input,
  });

const copied = (dir: string, name: string): string => {
  const target = path.join(dir, name);
  copyFileSync(examplePath(name), target);
  return target;
};

describe("a local agent chosen automatically", () => {
  it("is named before the send question", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const result = run(
        dir,
        `y\n${"1\n".repeat(ENOUGH_REPLIES)}`,
        "ask",
        copied(dir, "出張規程.txt"),
      );
      assertInOrder(result.stdout, [NOTICE, `${SEND_ARTICLES_QUESTION} [Y/n]`]);
      assert.ok(existsSync(calledIn(dir)), "the agent was not called");
    });
  });

  it("is not used with --yes, and nothing is sent", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const result = run(dir, "", "ask", copied(dir, "出張規程.txt"), "--yes");
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, new RegExp(REFUSED));
      assert.equal(existsSync(calledIn(dir)), false);
    });
  });

  it("is used with --yes when chosen on purpose, without the notice", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const result = run(dir, "", "ask", copied(dir, "出張規程.txt"), "--yes", "--llm", "claude");
      assert.ok(existsSync(calledIn(dir)), "the agent was not called");
      assert.equal(result.stdout.includes(NOTICE), false);
      assert.equal(result.stderr.includes(REFUSED), false);
    });
  });

  it("does not stop a run with --yes that sends nothing", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const source = copied(dir, "出張規程.txt");
      copied(dir, "出張規程.tadashi.json");
      const result = run(dir, "", "check", source, "--yes", "--no-lean");
      assert.equal(result.status, 1, result.stderr);
      assert.equal(result.stderr.includes(REFUSED), false);
      assert.equal(existsSync(calledIn(dir)), false);
    });
  });
});
