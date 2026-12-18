import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { NOTHING_SENT_MESSAGE, SEND_ARTICLES_QUESTION } from "../src/core/articleList.js";
import {
  assertInOrder,
  calledIn,
  envWith,
  inTempDir,
  markingClaude,
  SHEBANG_SKIP,
} from "./cliFakes.js";
import { cli, ENOUGH_REPLIES, runCliWithInput } from "./cliRun.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { examplePath } from "./helpers.js";

const HEADER = "ファイルから読み取った条文（";
const ASKED = `${SEND_ARTICLES_QUESTION} [Y/n]`;
const WILL_ASK_HINT = "と聞かれたら「いいえ」と答えて";
const runWith = (env: NodeJS.ProcessEnv, input: string, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], { encoding: "utf8", env, input });
const count = (text: string, part: string): number => text.split(part).length - 1;

describe("the send question comes at the first request to the model", () => {
  it("is not asked when resuming saved questions needs no request", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const source = path.join(dir, "r.txt");
      copyFileSync(examplePath("出張規程.txt"), source);
      assert.equal(runCliWithInput("", "ask", source, "--no-llm").status, 2);
      const env = envWith(markingClaude(dir));
      const resumed = runWith(
        env,
        `y\n${"1\n".repeat(ENOUGH_REPLIES)}`,
        "ask",
        source,
        "--llm",
        "claude",
      );
      assert.equal(resumed.status, 0, resumed.stderr);
      assert.ok(resumed.stdout.includes("前回の続きから始めますか？"), resumed.stdout);
      assert.ok(!resumed.stdout.includes(ASKED), resumed.stdout);
      assert.equal(existsSync(calledIn(dir)), false);
    });
  });

  it("is asked after the list, once, and a no leaves saved answers untouched", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const source = path.join(dir, "出張規程.txt");
      const state = path.join(dir, "出張規程.tadashi.json");
      copyFileSync(examplePath("出張規程.txt"), source);
      const saved: unknown = JSON.parse(readFileSync(examplePath("出張規程.tadashi.json"), "utf8"));
      writeFileSync(state, JSON.stringify({ ...Object(saved), formalization: null }));
      const before = readFileSync(state, "utf8");
      const result = runWith(
        envWith(markingClaude(dir)),
        "n\n",
        "check",
        source,
        "--llm",
        "claude",
        "--no-lean",
      );
      assert.equal(result.status, 2, result.stderr);
      assert.equal(count(result.stdout, HEADER), 1);
      assert.equal(count(result.stdout, ASKED), 1);
      assert.ok(result.stdout.indexOf(HEADER) < result.stdout.indexOf(ASKED));
      assert.ok(result.stdout.includes(NOTHING_SENT_MESSAGE), result.stdout);
      assert.ok(result.stdout.includes(WILL_ASK_HINT), result.stdout);
      assert.equal(existsSync(calledIn(dir)), false);
      assert.equal(readFileSync(state, "utf8"), before);
    });
  });
});

describe("the send question with --yes", () => {
  it(
    "with --yes, lists the articles, does not tell the reader to answer, and sends",
    SHEBANG_SKIP,
    () => {
      inTempDir((dir) => {
        const source = path.join(dir, "r.txt");
        copyFileSync(examplePath("出張規程.txt"), source);
        const result = runWith(
          envWith(markingClaude(dir)),
          "",
          "ask",
          source,
          "--llm",
          "claude",
          "--yes",
        );
        assert.ok(result.stdout.includes(HEADER), result.stdout);
        assert.ok(!result.stdout.includes("いいえ"), result.stdout);
        assert.ok(!result.stdout.includes(ASKED), result.stdout);
        assert.equal(existsSync(calledIn(dir)), true);
      });
    },
  );
});

describe("what comes before the send question", () => {
  it("reports a bad --llm before asking anything", () => {
    inTempDir((dir) => {
      const source = path.join(dir, "r.txt");
      copyFileSync(examplePath("出張規程.txt"), source);
      const result = runCliWithInput("", "ask", source, "--llm", "invalid");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /--llm には auto、api、claude/);
      assert.ok(!result.stdout.includes(ASKED));
    });
  });

  it("shows a carriage return in an article instead of letting it hide text", () => {
    inTempDir((dir) => {
      const source = path.join(dir, "cr.txt");
      writeFileSync(source, "第1条 申請を要する。\r第2条 事前に必ず承認を得る。\n");
      const result = runCliWithInput("1\n".repeat(ENOUGH_REPLIES), "ask", source, "--no-llm");
      assert.ok(
        result.stdout.includes("第1条 申請を要する。<U+000D>第2条 事前に必ず承認を得る。"),
        result.stdout,
      );
      assert.ok(!result.stdout.includes("\r"));
    });
  });
});

describe("declining at a section after resuming", () => {
  const longText = Array.from(
    { length: 120 },
    (_, index) => `第${index + 1}条 社員は、出張の前に上司へ申請し、承認を得なければならない。`,
  ).join("\n");

  it(
    "asks after the resume question, stops, and leaves the saved file as it was",
    SHEBANG_SKIP,
    () => {
      inTempDir((dir) => {
        const source = path.join(dir, "long.txt");
        const state = path.join(dir, "long.tadashi.json");
        writeFileSync(source, `${longText}\n`);
        const progress = { questions: [], sectionsRead: 1, sectionCount: 2, byModel: true };
        const saved = {
          version: 1,
          sourceFile: "long.txt",
          sourceDigest: sourceDigest(longText),
          answers: [],
          formalization: null,
          progress,
        };
        writeFileSync(state, JSON.stringify(saved));
        const before = readFileSync(state, "utf8");
        const result = runWith(
          envWith(markingClaude(dir)),
          "y\nn\n",
          "ask",
          source,
          "--llm",
          "claude",
        );
        assert.equal(result.status, 0, result.stderr);
        const listed = longText.split("\n").map((line) => `  ${line}`);
        assertInOrder(result.stdout, [
          `${HEADER}120 件）:\n${listed.join("\n")}\n`,
          "前回の続きから始めますか？",
          ASKED,
        ]);
        assert.equal(count(result.stdout, ASKED), 1);
        assert.ok(result.stdout.includes(NOTHING_SENT_MESSAGE), result.stdout);
        assert.equal(existsSync(calledIn(dir)), false);
        assert.equal(readFileSync(state, "utf8"), before);
      });
    },
  );
});

describe("declining after resuming a checkpoint with nothing left to answer", () => {
  it("leaves the checkpoint, so the next run offers to resume again", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const source = path.join(dir, "r.txt");
      const state = path.join(dir, "r.tadashi.json");
      copyFileSync(examplePath("出張規程.txt"), source);
      const text = readFileSync(source, "utf8");
      const progress = { questions: [], sectionsRead: 1, sectionCount: 1, byModel: true };
      const saved = {
        version: 1,
        sourceFile: "r.txt",
        sourceDigest: sourceDigest(text),
        answers: [],
        formalization: null,
        progress,
      };
      writeFileSync(state, JSON.stringify(saved));
      const before = readFileSync(state, "utf8");
      const env = envWith(markingClaude(dir));
      [0, 1].forEach(() => {
        const result = runWith(env, "y\nn\n", "check", source, "--llm", "claude", "--no-lean");
        assert.equal(result.status, 2, result.stderr);
        assertInOrder(result.stdout, ["前回の続きから始めますか？", ASKED, NOTHING_SENT_MESSAGE]);
        assert.equal(existsSync(calledIn(dir)), false);
        assert.equal(readFileSync(state, "utf8"), before);
      });
    });
  });
});
