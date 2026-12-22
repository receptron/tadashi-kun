import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { SEND_ARTICLES_QUESTION } from "../src/core/articleList.js";
import {
  assertInOrder,
  calledIn,
  envWith,
  inTempDir,
  markingAgent,
  markingClaude,
  SHEBANG_SKIP,
} from "./cliFakes.js";
import { cli, ENOUGH_REPLIES, runCliWithInput } from "./cliRun.js";
import { examplePath } from "./helpers.js";
import { checkedState, SOURCE } from "./rewriteCliRun.js";
import { splitArticles } from "../src/core/articles.js";
import { lineMarks } from "../src/core/lineMarks.js";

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
      assert.equal(result.stdout.split(NOTICE).length - 1, 1, result.stdout);
      assert.ok(existsSync(calledIn(dir)), "the agent was not called");
    });
  });

  it("is not named when resuming saved questions sends nothing", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const source = copied(dir, "出張規程.txt");
      assert.equal(runCliWithInput("", "ask", source, "--no-llm").status, 2);
      const resumed = run(
        dir,
        `y\n${"1\n".repeat(ENOUGH_REPLIES)}`,
        "ask",
        source,
        "--llm",
        "auto",
      );
      assert.equal(resumed.status, 0, resumed.stderr);
      assert.equal(resumed.stdout.includes(NOTICE), false, resumed.stdout);
      assert.equal(existsSync(calledIn(dir)), false);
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

// Only the fake agent and a link to node on PATH, so no agent installed beside node is found.
const runWithOnly = (bin: string, input: string, ...args: string[]) => {
  const node = path.join(bin, "node");
  if (!existsSync(node)) symlinkSync(process.execPath, node);
  return spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    env: { ...envWith(bin), PATH: bin },
    input,
  });
};

describe("a refusal with --yes", () => {
  it("covers codex chosen automatically too", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const bin = markingAgent(dir, "codex");
      const result = runWithOnly(bin, "", "ask", copied(dir, "出張規程.txt"), "--yes");
      assert.equal(result.status, 2, result.stderr);
      assert.match(
        result.stderr,
        /--yes のため、手元で動く codex（Codex）に条文を渡す前に止めました/,
      );
      assert.equal(existsSync(calledIn(dir)), false);
    });
  });

  it(
    "comes before any answer is chosen in a resumed check, and saves nothing",
    SHEBANG_SKIP,
    () => {
      inTempDir((dir) => {
        const source = copied(dir, "出張規程.txt");
        const bin = markingClaude(dir);
        // One answer, then the input ends: the questions are saved with the rest still open.
        const started = runWithOnly(bin, "1\n", "ask", source, "--no-llm");
        assert.match(started.stderr, /入力が終わったので止めました/);
        const saved = path.join(dir, "出張規程.tadashi.json");
        const before = readFileSync(saved, "utf8");
        const result = runWithOnly(bin, "", "check", source, "--yes", "--no-lean");
        assert.equal(result.status, 2, result.stderr);
        assert.match(result.stderr, new RegExp(REFUSED));
        assert.equal(readFileSync(saved, "utf8"), before);
        assert.equal(existsSync(calledIn(dir)), false);
      });
    },
  );
});

// Saved answers and formulas for the bundled example, recorded against its text and lines.
const withSaved = (dir: string): { source: string; saved: string; before: string } => {
  const source = path.join(dir, "規程.txt");
  const saved = path.join(dir, "規程.tadashi.json");
  writeFileSync(source, SOURCE);
  writeFileSync(saved, JSON.stringify(checkedState({ lines: lineMarks(splitArticles(SOURCE)) })));
  return { source, saved, before: readFileSync(saved, "utf8") };
};

const assertRefusedUntouched = (
  dir: string,
  result: ReturnType<typeof run>,
  saved: { saved: string; before: string },
): void => {
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, new RegExp(REFUSED));
  assert.equal(readFileSync(saved.saved, "utf8"), saved.before);
  assert.equal(existsSync(calledIn(dir)), false);
};

describe("a refusal with --yes, in the other commands", () => {
  it("stops a check of changed lines before sending them", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const saved = withSaved(dir);
      const text = readFileSync(saved.source, "utf8");
      writeFileSync(saved.source, text.replace("事前に申請する", "前もって申請する"));
      assertRefusedUntouched(dir, run(dir, "", "check", saved.source, "--yes", "--no-lean"), saved);
    });
  });

  it("stops rewrite before sending, and writes no draft", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const saved = withSaved(dir);
      assertRefusedUntouched(dir, run(dir, "", "rewrite", saved.source, "--yes"), saved);
      assert.deepEqual(
        readdirSync(dir).filter((name) => name.includes("書き直し案")),
        [],
      );
    });
  });

  it("leaves the overwrite safeguard to speak first in a full check", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const saved = withSaved(dir);
      writeFileSync(saved.saved, JSON.stringify(checkedState()));
      const before = readFileSync(saved.saved, "utf8");
      writeFileSync(saved.source, SOURCE.replace("事前に申請する", "前もって申請する"));
      const result = run(dir, "", "check", saved.source, "--yes", "--no-lean");
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /上書きしないよう止めました/);
      assert.equal(result.stderr.includes(REFUSED), false);
      assert.equal(readFileSync(saved.saved, "utf8"), before);
    });
  });

  it("leaves the overwrite safeguard to speak first", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const saved = withSaved(dir);
      const result = run(dir, "", "formalize", saved.source, "--yes");
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /上書きしないよう止めました/);
      assert.equal(result.stderr.includes(REFUSED), false);
      assert.equal(readFileSync(saved.saved, "utf8"), saved.before);
    });
  });
});
