import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { NOTHING_SENT_MESSAGE, SEND_ARTICLES_QUESTION } from "../src/core/articleList.js";
import { childEnv, cli, runCli } from "./cliRun.js";
import { examplePath } from "./helpers.js";

const HEADER = /ファイルから読み取った条文（\d+ 件）:/;
const FIRST_ARTICLE = "第1条 出張する場合は、事前に申請する。";

const inTempDir = (body: (dir: string) => void): void => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-list-"));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// A claude that leaves a mark when called, so a test can prove nothing was sent.
const markingClaude = (dir: string): string => {
  const bin = path.join(dir, "bin");
  const script = [
    "#!/usr/bin/env node",
    'if (process.argv.includes("--version")) process.exit(0);',
    `require("node:fs").writeFileSync(${JSON.stringify(path.join(dir, "called"))}, "");`,
    "process.exit(3);",
  ].join("\n");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "claude"), script, { mode: 0o755 });
  return bin;
};

describe("the list of read articles", () => {
  it("is shown before asking, without a question when nothing goes to the model", () => {
    inTempDir((dir) => {
      const source = path.join(dir, "r.txt");
      copyFileSync(examplePath("出張規程.txt"), source);
      const result = runCli("ask", source, "--no-llm", "--yes");
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, HEADER);
      assert.ok(result.stdout.includes(`  ${FIRST_ARTICLE}`), result.stdout);
      assert.ok(!result.stdout.includes(SEND_ARTICLES_QUESTION));
      assert.ok(result.stdout.indexOf(FIRST_ARTICLE) < result.stdout.indexOf("曖昧な箇所"));
    });
  });

  it("is shown when check reuses saved work, without a question", () => {
    inTempDir((dir) => {
      const source = path.join(dir, "出張規程.txt");
      copyFileSync(examplePath("出張規程.txt"), source);
      copyFileSync(examplePath("出張規程.tadashi.json"), path.join(dir, "出張規程.tadashi.json"));
      const result = runCli("check", source, "--no-lean");
      assert.notEqual(result.status, 2, result.stderr);
      assert.match(result.stdout, HEADER);
      assert.ok(!result.stdout.includes(SEND_ARTICLES_QUESTION));
    });
  });
});

describe("answering the question about the read articles", () => {
  it(
    "stops before anything is sent when the reader answers no",
    { skip: process.platform === "win32" ? "the fake claude is a shebang script" : false },
    () => {
      inTempDir((dir) => {
        const env = {
          ...childEnv,
          PATH: `${markingClaude(dir)}${path.delimiter}${childEnv.PATH ?? ""}`,
        };
        const source = path.join(dir, "r.txt");
        copyFileSync(examplePath("出張規程.txt"), source);
        const run = (command: string) =>
          spawnSync(
            process.execPath,
            ["--import", "tsx", cli, command, source, "--llm", "claude", "--no-lean"],
            {
              encoding: "utf8",
              env,
              input: "n\n",
            },
          );
        const checked = run("check");
        assert.equal(checked.status, 2, checked.stderr);
        const asked = run("ask");
        assert.equal(asked.status, 0, asked.stderr);
        [checked, asked].forEach((result) => {
          assert.match(result.stdout, HEADER);
          assert.ok(result.stdout.includes(SEND_ARTICLES_QUESTION), result.stdout);
          assert.ok(result.stdout.includes(NOTHING_SENT_MESSAGE), result.stdout);
        });
        assert.equal(existsSync(path.join(dir, "called")), false);
        assert.equal(existsSync(path.join(dir, "r.tadashi.json")), false);
      });
    },
  );
});

describe("the question before formalize, and verify", () => {
  it(
    "asks before formalize sends the text, even with every answer already saved",
    { skip: process.platform === "win32" ? "the fake claude is a shebang script" : false },
    () => {
      inTempDir((dir) => {
        const bin = markingClaude(dir);
        const env = { ...childEnv, PATH: `${bin}${path.delimiter}${childEnv.PATH ?? ""}` };
        const source = path.join(dir, "出張規程.txt");
        const state = path.join(dir, "出張規程.tadashi.json");
        copyFileSync(examplePath("出張規程.txt"), source);
        copyFileSync(examplePath("出張規程.tadashi.json"), state);
        const before = readFileSync(state, "utf8");
        const args = ["--import", "tsx", cli, "formalize", source, "--llm", "claude"];
        const result = spawnSync(process.execPath, args, {
          encoding: "utf8",
          env,
          input: "y\nn\n",
        });
        assert.equal(result.status, 0, result.stderr);
        assert.ok(result.stdout.includes(SEND_ARTICLES_QUESTION), result.stdout);
        assert.ok(result.stdout.includes(NOTHING_SENT_MESSAGE), result.stdout);
        assert.equal(existsSync(path.join(dir, "called")), false);
        assert.equal(readFileSync(state, "utf8"), before);
      });
    },
  );

  it("is not shown by verify, which sends nothing", () => {
    inTempDir((dir) => {
      const state = path.join(dir, "出張規程.tadashi.json");
      copyFileSync(examplePath("出張規程.txt"), path.join(dir, "出張規程.txt"));
      copyFileSync(examplePath("出張規程.tadashi.json"), state);
      const result = runCli("verify", state, "--no-lean");
      assert.notEqual(result.status, 2, result.stderr);
      assert.doesNotMatch(result.stdout, HEADER);
      assert.equal(readFileSync(state, "utf8").length > 0, true);
    });
  });
});
