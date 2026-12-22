import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { LEAN_FILE_ADVICE, runLean } from "../src/node/lean.js";
import { CONNECTION_ADVICE, RETRY_ADVICE } from "../src/core/apiFailure.js";
import { CLAUDE_CODE_ADVICE } from "../src/node/llm.js";
import { INPUT_ENDED } from "../src/node/terminal.js";
import { envWith, inTempDir, markingClaude, SHEBANG_SKIP } from "./cliFakes.js";
import { childEnv, cli } from "./cliRun.js";
import { examplePath, fixturePath } from "./helpers.js";

const CHILD_TIMEOUT_MS = 60_000;
const UNREACHABLE_API = "http://127.0.0.1:9";

const run = (env: NodeJS.ProcessEnv, input: string, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    env,
    input,
    timeout: CHILD_TIMEOUT_MS,
  });

const copyExample = (dir: string): string => {
  const file = path.join(dir, "規程.txt");
  copyFileSync(examplePath("出張規程.txt"), file);
  return file;
};

// A claude that answers with text the program cannot read as the shape it asked for.
const garbledClaude = (dir: string): string => {
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const script = [
    "#!/usr/bin/env node",
    'if (process.argv.includes("--version")) process.exit(0);',
    'process.stdout.write("形になっていない答え");',
  ].join("\n");
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

// A claude that answers the availability check and then deletes itself, so running it fails to start.
const vanishingClaude = (dir: string): string => {
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const script = [
    "#!/usr/bin/env node",
    'process.getBuiltinModule("node:fs").unlinkSync(process.argv[1]);',
    "process.exit(0);",
  ].join("\n");
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

describe("errors from the language model say what to do next", () => {
  it("claude exiting with an error", SHEBANG_SKIP, () =>
    inTempDir((dir) => {
      const result = run(
        envWith(markingClaude(dir)),
        "",
        "check",
        copyExample(dir),
        "--yes",
        "--llm",
        "claude",
      );
      assert.equal(result.status, 2);
      assert.match(
        result.stderr,
        /claude コマンドが終了値 3 で終わりました。Claude Code が使える状態か/,
      );
      assert.ok(result.stderr.includes(CLAUDE_CODE_ADVICE), result.stderr);
      assert.match(
        result.stderr,
        /ログインしているかなど）を確かめてから、もう一度実行してください/,
      );
    }),
  );

  it("claude answering in a shape that cannot be read", SHEBANG_SKIP, () =>
    inTempDir((dir) => {
      const result = run(
        envWith(garbledClaude(dir)),
        "",
        "check",
        copyExample(dir),
        "--yes",
        "--llm",
        "claude",
      );
      assert.equal(result.status, 2);
      assert.match(result.stderr, /claude コマンドの答えを決まった形として読めませんでした/);
      assert.match(result.stderr, new RegExp(`。${RETRY_ADVICE}$`, "m"));
      assert.match(result.stderr, /。もう一度実行してください/);
    }),
  );

  it("no API credentials at all", () =>
    inTempDir((dir) => {
      const env = { ...childEnv, HOME: dir, USERPROFILE: dir, ANTHROPIC_BASE_URL: UNREACHABLE_API };
      const result = run(env, "", "check", copyExample(dir), "--yes", "--llm", "api");
      assert.equal(result.status, 2, result.stderr);
      assert.match(
        result.stderr,
        /API の認証情報を使えませんでした: .+。API の認証情報を用意し、すでに設定しているときはその設定を確かめてください（`ant auth login`、ANTHROPIC_API_KEY、ANTHROPIC_AUTH_TOKEN など）$/m,
      );
      assert.doesNotMatch(result.stderr, /決まった形として読めませんでした/);
    }));

  it("the Claude API failing to answer", () =>
    inTempDir((dir) => {
      const env = { ...childEnv, ANTHROPIC_API_KEY: "x", ANTHROPIC_BASE_URL: UNREACHABLE_API };
      const result = run(env, "", "check", copyExample(dir), "--yes", "--llm", "api");
      assert.equal(result.status, 2);
      assert.match(
        result.stderr,
        /Claude API（.+）の呼び出しに失敗しました: API に届かないか、時間内に答えが返りませんでした: /,
      );
      assert.ok(result.stderr.includes(CONNECTION_ADVICE), result.stderr);
      assert.match(
        result.stderr,
        /。接続先（ANTHROPIC_BASE_URL を設定しているときはその宛先）とインターネットへの接続を確かめてから、もう一度実行してください（tadashi-kun doctor --llm api で用意を確かめられます）$/m,
      );
      assert.doesNotMatch(result.stderr, /undefined/);
    }));
});

describe("other errors say what to do next", () => {
  it("input ending at a question", SHEBANG_SKIP, () =>
    inTempDir((dir) => {
      const result = run(envWith(markingClaude(dir)), "", "check", copyExample(dir));
      assert.equal(result.status, 2);
      assert.ok(result.stderr.includes(INPUT_ENDED), result.stderr);
      assert.match(result.stderr, /止めました。もう一度実行して、聞かれたことに答えてください$/m);
    }),
  );

  it("a missing document file", () =>
    inTempDir((dir) => {
      const result = run(childEnv, "", "check", path.join(dir, "無い.txt"), "--no-llm");
      assert.equal(result.status, 2);
      assert.match(
        result.stderr,
        /文章のファイルが見つかりません: .+。ファイルの名前と場所を確かめてください/,
      );
    }));

  it("a directory given as the document", () =>
    inTempDir((dir) => {
      mkdirSync(path.join(dir, "フォルダ"));
      const result = run(childEnv, "", "check", path.join(dir, "フォルダ"), "--no-llm");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /文章のファイルではありません: .+。文章を保存したファイル/);
    }));

  it("a Lean check file that cannot be written", { skip: process.platform === "win32" }, () =>
    inTempDir((dir) => {
      const saved = path.join(dir, "出張規程.tadashi.json");
      copyFileSync(examplePath("出張規程.tadashi.json"), saved);
      const env = { ...childEnv, TMPDIR: path.join(dir, "無いフォルダ") };
      const result = run(env, "", "verify", saved, "--lean", process.execPath);
      assert.equal(result.status, 2);
      assert.ok(result.stderr.includes(LEAN_FILE_ADVICE), result.stderr);
      assert.match(
        result.stderr,
        /用意できませんでした（.+）: .+。一時ファイルを置く場所に書き込めるか/,
      );
    }),
  );
});

describe("file errors say what to do next only where it helps", () => {
  it("does not ask about permissions when the document's content is the problem", () =>
    inTempDir((dir) => {
      const table = path.join(dir, "表.md");
      writeFileSync(table, "| a | b |\n| --- | --- |\n| 1 | 2 | 3 |\n");
      const result = run(childEnv, "", "check", table, "--no-llm");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /見出しの行よりマスの多い行があります/);
      assert.doesNotMatch(result.stderr, /許可/);
    }));

  it("a Lean file that cannot be kept where --lean-out says", () =>
    inTempDir((dir) => {
      const saved = path.join(dir, "出張規程.tadashi.json");
      copyFileSync(examplePath("出張規程.tadashi.json"), saved);
      const args = ["verify", saved, "--lean", process.execPath, "--lean-out", dir];
      const result = run(childEnv, "", ...args);
      assert.equal(result.status, 2);
      assert.match(
        result.stderr,
        /用意できませんでした（.+）: .+。一時ファイルを置く場所に書き込めるか、--lean-out を付けたときはその場所に書き込めるか/,
      );
      assert.match(result.stderr, /（--no-lean を付けると、Lean での確認を省いて進めます）$/m);
    }));
});

describe("a claude command that cannot be started", () => {
  it("says to check Claude Code", SHEBANG_SKIP, () =>
    inTempDir((dir) => {
      // Only node stays on PATH, so no other claude is found once the fake one is gone.
      const env = {
        ...childEnv,
        PATH: [vanishingClaude(dir), path.dirname(process.execPath)].join(path.delimiter),
      };
      const result = run(env, "", "check", copyExample(dir), "--yes", "--llm", "claude");
      assert.equal(result.status, 2, result.stderr);
      assert.match(
        result.stderr,
        /claude コマンドを実行できませんでした: .+。Claude Code が使える状態か/,
      );
    }),
  );
});

describe("a Lean that cannot be started", () => {
  const TOO_LONG_NAME_LENGTH = 5000;
  it(
    "says to check where Lean is, not where files are written",
    { skip: process.platform === "win32" },
    async () => {
      const leanPath = "l".repeat(TOO_LONG_NAME_LENGTH);
      await assert.rejects(runLean(leanPath, "", undefined), (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(
          error.message,
          /^Lean を起動できませんでした（l+）: .+。表示された Lean が実行できるかを確かめてください（Lean の場所は --lean か TADASHI_LEAN で指定できます。--no-lean を付けると、Lean での確認を省いて進めます）$/,
        );
        assert.doesNotMatch(error.message, /一時ファイル/);
        return true;
      });
    },
  );

  it("a Lean path that does not exist says the same, and still exits with 2", () =>
    inTempDir((dir) => {
      const saved = path.join(dir, "出張規程.tadashi.json");
      copyFileSync(examplePath("出張規程.tadashi.json"), saved);
      const result = run(childEnv, "", "verify", saved, "--lean", path.join(dir, "無い-lean"));
      assert.equal(result.status, 2, result.stderr);
      assert.match(
        result.stderr,
        /Lean を起動できませんでした（.+無い-lean）: .+。表示された Lean が実行できるかを確かめてください/,
      );
      assert.doesNotMatch(result.stderr, /終了値が null/);
    }));
});

describe("a document that cannot be read, given to the command line", () => {
  it("says to give a re-saved document a name of its own", () =>
    inTempDir((dir) => {
      const blank = path.join(dir, "白紙.pdf");
      copyFileSync(fixturePath("白紙.pdf"), blank);
      const result = run(childEnv, "", "check", blank, "--no-llm", "--no-lean");
      assert.equal(result.status, 2, result.stderr);
      assert.match(
        result.stderr,
        /画像だけの PDF.+。保存し直した文章を調べるときは、\.txt などの前の部分も新しい名前にして、そのファイルを指定してください（質問だけなら ask、検査までなら check を実行します）$/m,
      );
    }));

  it("does not double the full stop after a name that ends in 。", () =>
    inTempDir((dir) => {
      const result = run(childEnv, "", "check", path.join(dir, "無い。"), "--no-llm");
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, /無い。ファイルの名前と場所を確かめてください/);
      assert.doesNotMatch(result.stderr, /。。/);
    }));
});
