import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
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
import { stateSchema } from "../src/core/state.js";
import { examplePath } from "./helpers.js";

const HEADER = "ファイルから読み取った条文（";
const ASKED = `${SEND_ARTICLES_QUESTION} [Y/n]`;
const FORMULA_RESUME = "式に直すのを、前回の続きから始めますか？";
const READ_ONLY = 0o444;
const CHILD_TIMEOUT_MS = 60_000;
const WILL_ASK_HINT = "と聞かれたら「いいえ」と答えて";
const runWith = (env: NodeJS.ProcessEnv, input: string, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], { encoding: "utf8", env, input });
const count = (text: string, part: string): number => text.split(part).length - 1;

const longText = Array.from(
  { length: 120 },
  (_, index) => `第${index + 1}条 社員は、出張の前に上司へ申請し、承認を得なければならない。`,
).join("\n");

const withFormalizing = (dir: string, sectionsDone: number): string => {
  writeFileSync(path.join(dir, "long.txt"), `${longText}\n`);
  const example = stateSchema.parse(
    JSON.parse(readFileSync(examplePath("出張規程.tadashi.json"), "utf8")),
  );
  const formalizing = {
    formalization: example.formalization,
    sectionsDone,
    sectionCount: 2,
  };
  const saved = {
    version: 1,
    sourceFile: "long.txt",
    sourceDigest: sourceDigest(longText),
    answers: [],
    formalization: null,
    formalizing,
  };
  const state = path.join(dir, "long.tadashi.json");
  writeFileSync(state, JSON.stringify(saved));
  return state;
};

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
      assertInOrder(resumed.stdout, [HEADER, "前回の続きから始めますか？"]);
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

describe("declining after resuming saved questions with some left", () => {
  it("keeps the answers typed this run and sends nothing", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const source = path.join(dir, "r.txt");
      const state = path.join(dir, "r.tadashi.json");
      copyFileSync(examplePath("出張規程.txt"), source);
      assert.equal(runCliWithInput("1\n", "ask", source, "--no-llm").status, 2);
      const questions =
        stateSchema.parse(JSON.parse(readFileSync(state, "utf8"))).progress?.questions ?? [];
      const input = `y\n${"1\n".repeat(questions.length - 1)}n\n`;
      const result = runWith(
        envWith(markingClaude(dir)),
        input,
        "check",
        source,
        "--llm",
        "claude",
        "--no-lean",
      );
      assert.equal(result.status, 2, result.stderr);
      assertInOrder(result.stdout, [
        "前回の続きから始めますか？",
        `（${questions.length}/`,
        ASKED,
        NOTHING_SENT_MESSAGE,
      ]);
      assert.equal(existsSync(calledIn(dir)), false);
      const { answers } = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.equal(answers.length, questions.length);
    });
  });
});

describe("resuming a half-made formula", () => {
  it("asks before the section left and, on a no, leaves the file as it was", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const state = withFormalizing(dir, 1);
      const before = readFileSync(state, "utf8");
      const result = runWith(
        envWith(markingClaude(dir)),
        "y\nn\n",
        "formalize",
        path.join(dir, "long.txt"),
        "--llm",
        "claude",
      );
      assert.equal(result.status, 0, result.stderr);
      assertInOrder(result.stdout, [HEADER, FORMULA_RESUME, ASKED, NOTHING_SENT_MESSAGE]);
      assert.equal(existsSync(calledIn(dir)), false);
      assert.equal(readFileSync(state, "utf8"), before);
    });
  });

  it("finishes without asking when no section is left", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      withFormalizing(dir, 2);
      const result = runWith(
        envWith(markingClaude(dir)),
        "y\n",
        "formalize",
        path.join(dir, "long.txt"),
        "--llm",
        "claude",
      );
      assert.equal(result.status, 0, result.stderr);
      assertInOrder(result.stdout, [HEADER, FORMULA_RESUME]);
      assert.ok(!result.stdout.includes(ASKED), result.stdout);
      assert.equal(existsSync(calledIn(dir)), false);
    });
  });

  it("declines with a read-only saved file and still stops cleanly", SHEBANG_SKIP, () => {
    inTempDir((dir) => {
      const state = withFormalizing(dir, 1);
      chmodSync(state, READ_ONLY);
      const before = readFileSync(state, "utf8");
      const result = runWith(
        envWith(markingClaude(dir)),
        "y\nn\n",
        "formalize",
        path.join(dir, "long.txt"),
        "--llm",
        "claude",
      );
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.includes(NOTHING_SENT_MESSAGE), result.stdout);
      assert.equal(readFileSync(state, "utf8"), before);
    });
  });
});

const answerNoAfterEditing = (
  env: NodeJS.ProcessEnv,
  edit: () => void,
  args: string[],
): Promise<{ status: number | null; stdout: string }> =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, ["--import", "tsx", cli, ...args], {
      env,
      timeout: CHILD_TIMEOUT_MS,
    });
    const output = { stdout: "", answered: false };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      output.stdout += chunk;
      if (output.answered || !output.stdout.includes(ASKED)) return;
      output.answered = true;
      edit();
      child.stdin.end("n\n");
    });
    child.stdin.write("y\n");
    child.on("close", (status) => resolve({ status, stdout: output.stdout }));
  });

describe("declining after someone else changed the saved file", () => {
  it("keeps their change instead of putting the start back", SHEBANG_SKIP, async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-edit-"));
    try {
      const source = path.join(dir, "r.txt");
      const state = path.join(dir, "r.tadashi.json");
      copyFileSync(examplePath("出張規程.txt"), source);
      const progress = { questions: [], sectionsRead: 1, sectionCount: 1, byModel: true };
      const saved = {
        version: 1,
        sourceFile: "r.txt",
        sourceDigest: sourceDigest(readFileSync(source, "utf8")),
        answers: [],
        formalization: null,
        progress,
      };
      writeFileSync(state, JSON.stringify(saved));
      const edited = JSON.stringify({ ...saved, progress: undefined, note: "edited" });
      const args = ["check", source, "--llm", "claude", "--no-lean"];
      const result = await answerNoAfterEditing(
        envWith(markingClaude(dir)),
        () => writeFileSync(state, edited),
        args,
      );
      assert.equal(result.status, 2, result.stdout);
      assert.ok(result.stdout.includes(NOTHING_SENT_MESSAGE), result.stdout);
      assert.equal(readFileSync(state, "utf8"), edited);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a formula checkpoint with a local agent chosen automatically", () => {
  it(
    "is refused with --yes when a section is still to send, and saves nothing",
    SHEBANG_SKIP,
    () => {
      inTempDir((dir) => {
        const env = envWith(markingClaude(dir));
        const long = path.join(dir, "long.txt");
        [["formalize"], ["check", "--no-lean"]].forEach(([command, ...rest]) => {
          const state = withFormalizing(dir, 1);
          const before = readFileSync(state, "utf8");
          const result = runWith(env, "", command, long, "--yes", ...rest);
          assert.equal(result.status, 2, `${command}: ${result.stderr}`);
          assert.ok(result.stderr.includes("に条文を渡す前に止めました"), result.stderr);
          assert.equal(readFileSync(state, "utf8"), before, command);
          assert.equal(existsSync(calledIn(dir)), false, command);
        });
      });
    },
  );

  it(
    "finishes with --yes and a local agent chosen automatically, as nothing is sent",
    SHEBANG_SKIP,
    () => {
      inTempDir((dir) => {
        withFormalizing(dir, 2);
        const env = envWith(markingClaude(dir));
        const long = path.join(dir, "long.txt");
        const formalized = runWith(env, "", "formalize", long, "--yes");
        assert.equal(formalized.status, 0, formalized.stderr);
        withFormalizing(dir, 2);
        const checked = runWith(env, "", "check", long, "--yes", "--no-lean");
        assert.ok(!checked.stderr.includes("に条文を渡す前に止めました"), checked.stderr);
        assert.notEqual(checked.status, 2, checked.stderr);
        assert.equal(existsSync(calledIn(dir)), false);
      });
    },
  );
});
