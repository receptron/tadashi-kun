import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

// Two copies of the same work, one checked without --read-back and one with it: only lines are
// added at the end, and the status and the save are the same.
const twins = (
  dir: string,
  prepare: (copy: string) => string[],
  lean: (copy: string) => string[] = () => ["--no-lean"],
) => {
  const [plainDir, readBackDir] = ["plain", "read-back"].map((name) => path.join(dir, name));
  const runIn = (copy: string, ...extra: string[]) => {
    mkdirSync(copy);
    const args = prepare(copy);
    const env = envWith(answeringClaude(copy, false));
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        cli,
        "check",
        ...args,
        ...lean(copy),
        "--yes",
        "--llm",
        "claude",
        ...extra,
      ],
      { encoding: "utf8", env },
    );
    const saved = readFileSync(path.join(copy, `${path.parse(args[0] ?? "").name}.tadashi.json`));
    return { status: result.status, stdout: result.stdout.replaceAll(copy, "<copy>"), saved };
  };
  const plain = runIn(plainDir);
  const readBack = runIn(readBackDir, "--read-back");
  assert.ok(plain.stdout.includes("結果:") || plain.stdout.includes(KEEPS_SAVE), plain.stdout);
  assert.equal(readBack.status, plain.status);
  assert.ok(readBack.stdout.startsWith(plain.stdout));
  assert.ok(readBack.stdout.slice(plain.stdout.length).includes(READ_BACK_HEADING));
  assert.ok(readBack.saved.equals(plain.saved));
  return readBack.status;
};

const KEEPS_SAVE = "確かめ終わらなかったので、答えのファイルは書き換えていません";

// A Lean that runs and reports a failed check.
const failingLean = (copy: string): string[] => {
  const lean = path.join(copy, "fake-lean");
  writeFileSync(
    lean,
    '#!/usr/bin/env node\nprocess.stderr.write("error: 試しの失敗\\n");\nprocess.exit(1);\n',
    { mode: 0o755 },
  );
  return ["--lean", lean];
};

const withoutArticle2 = (copy: string): string[] => {
  const source = copied(copy);
  const lines = readFileSync(source, "utf8").split("\n");
  writeFileSync(source, lines.filter((line) => !line.startsWith("第2条")).join("\n"));
  return [source];
};

describe("check --read-back keeps every result", () => {
  it("with a conflict", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      assert.equal(
        twins(dir, (copy) => [copied(copy, "出張規程")]),
        1,
      );
    });
  });

  it("with an example the rules do not follow, read for the first time", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const status = twins(dir, (copy) => {
        const examples = path.join(copy, "例.txt");
        writeFileSync(examples, "日帰りの出張 → 旅費は出ない\n");
        return [copied(copy), "--examples", examples];
      });
      assert.equal(status, 3);
    });
  });

  it("after the text changed since the save", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      assert.equal(twins(dir, withoutArticle2), 0);
    });
  });
});

describe("check --read-back keeps a failed Lean check", () => {
  it("on saved work", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      assert.equal(
        twins(dir, (copy) => [copied(copy)], failingLean),
        2,
      );
    });
  });

  it("after the text changed, keeping the old save", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      assert.equal(twins(dir, withoutArticle2, failingLean), 2);
    });
  });
});
