import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  readdirSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  symlinkSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { sourceDigest } from "../src/core/sourceChange.js";
import { stateSchema } from "../src/core/state.js";
import { examplePath, fixturePath, loadExample } from "./helpers.js";

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "node", "cli.ts");

// No API credentials reach the child; tests that need a model put a fake `claude` first on PATH.
const childEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith("ANTHROPIC_")),
);

const runCli = (...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    env: childEnv,
  });

const ENOUGH_REPLIES = 100;

const runCliWithInput = (input: string, ...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
    encoding: "utf8",
    env: childEnv,
    input,
  });

const replies = (first: string): string => `${first}\n${"1\n".repeat(ENOUGH_REPLIES)}`;

describe("tadashi-kun verify", () => {
  it("exits 1 and names the conflict for the example", () => {
    const result = runCli("verify", examplePath("出張規程.tadashi.json"), "--no-lean");
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stdout, /矛盾 1:/);
  });

  it("exits 0 for the fixed example", () => {
    const result = runCli("verify", examplePath("出張規程-修正版.tadashi.json"), "--no-lean");
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /矛盾は見つかりませんでした/);
  });

  it("prints usage and exits 2 without a command, and 0 with --help", () => {
    assert.equal(runCli().status, 2);
    assert.equal(runCli("--help").status, 0);
    assert.equal(runCli("unknown", "x").status, 2);
  });

  it("explains a bad --llm value", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      const source = path.join(dir, "rules.txt");
      copyFileSync(examplePath("出張規程.txt"), source);
      const result = runCli("ask", source, "--llm", "openai", "--yes");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /--llm には/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("questions stopped partway", () => {
  const stopAfterOneAnswer = (): { dir: string; source: string; state: string } => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    const source = path.join(dir, "r.txt");
    copyFileSync(examplePath("出張規程.txt"), source);
    const stopped = runCliWithInput("1\n", "ask", source, "--no-llm");
    assert.equal(stopped.status, 2, stopped.stdout);
    return { dir, source, state: path.join(dir, "r.tadashi.json") };
  };

  it("keeps the answers given so far, and formalize refuses until the rest are answered", () => {
    const { dir, source, state } = stopAfterOneAnswer();
    try {
      const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.equal(saved.answers.length, 1);
      const before = readFileSync(state, "utf8");
      const refused = runCli("formalize", source, "--no-llm");
      assert.equal(refused.status, 2);
      assert.match(refused.stderr, /質問の途中で止まっています/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ask continues from the next question, and the saved file loses its progress at the end", () => {
    const { dir, source, state } = stopAfterOneAnswer();
    try {
      const resumed = runCliWithInput(replies("y"), "ask", source, "--no-llm");
      assert.equal(resumed.status, 0, resumed.stderr);
      assert.match(resumed.stdout, /前回の続きから始めますか？（答えた質問 1 問）/);
      assert.match(resumed.stdout, /（1 問は答え済みです）/);
      assert.doesNotMatch(resumed.stdout, /捨てて/);
      const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.equal(saved.answers.length, 6);
      assert.equal(saved.progress, undefined);
      assert.deepEqual(
        readdirSync(dir).filter((name) => name.endsWith(".tmp")),
        [],
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("saved work", () => {
  const copyExample = (): { dir: string; source: string; state: string } => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    const source = path.join(dir, "出張規程.txt");
    const state = path.join(dir, "出張規程.tadashi.json");
    copyFileSync(examplePath("出張規程.txt"), source);
    copyFileSync(examplePath("出張規程.tadashi.json"), state);
    return { dir, source, state };
  };

  it("check reuses the saved formalization instead of asking again", () => {
    const { dir, source, state } = copyExample();
    try {
      const before = readFileSync(state, "utf8");
      const result = runCli("check", source, "--no-llm", "--no-lean", "--yes");
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stdout, /保存済みの論理式を使います/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ask with --yes refuses to overwrite saved work", () => {
    const { dir, source, state } = copyExample();
    try {
      const before = readFileSync(state, "utf8");
      const result = runCli("ask", source, "--no-llm", "--yes");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /上書きしないよう止めました/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const withSavedText = (savedText: string): { dir: string; source: string; state: string } => {
    const copy = copyExample();
    const saved: unknown = JSON.parse(readFileSync(copy.state, "utf8"));
    writeFileSync(
      copy.state,
      JSON.stringify({ ...Object(saved), sourceDigest: sourceDigest(savedText) }),
    );
    return copy;
  };

  const originalText = readFileSync(examplePath("出張規程.txt"), "utf8");
  const editedText = originalText.replace("事前に申請する", "事後に届け出る");

  it("check notices an edited text and, with --yes, stops instead of discarding", () => {
    const { dir, source, state } = withSavedText(originalText);
    try {
      writeFileSync(source, editedText);
      const before = readFileSync(state, "utf8");
      const result = runCli("check", source, "--llm", "api", "--no-lean", "--yes");
      assert.equal(result.status, 2);
      assert.match(result.stdout, /文章が、保存したときから変わっています/);
      assert.match(result.stderr, /上書きしないよう止めました/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("check keeps reusing saved work when only line endings and blank lines differ", () => {
    const { dir, source } = withSavedText(originalText);
    try {
      writeFileSync(source, `\n${originalText.replace(/\n/g, "\r\n")}\n`);
      const result = runCli("check", source, "--no-llm", "--no-lean", "--yes");
      assert.equal(result.status, 1, result.stderr);
      assert.doesNotMatch(result.stdout, /変わっています/);
      assert.match(result.stdout, /保存済みの論理式を使います/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("verify warns that its result is about the earlier text", () => {
    const { dir, source } = withSavedText(originalText);
    try {
      writeFileSync(source, editedText);
      const result = runCli("verify", source, "--no-lean");
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stdout, /注意: 文章が、論理式を作ったときから変わっています/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ask saves the text it read, so a later check can compare against it", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      const source = path.join(dir, "rules.txt");
      copyFileSync(examplePath("出張規程.txt"), source);
      const result = runCli("ask", source, "--no-llm", "--yes");
      assert.equal(result.status, 0, result.stderr);
      const statePath = path.join(dir, "rules.tadashi.json");
      assert.ok(existsSync(statePath));
      const saved: unknown = JSON.parse(readFileSync(statePath, "utf8"));
      assert.equal(Object(saved).sourceDigest, sourceDigest(originalText));
      assert.doesNotMatch(readFileSync(statePath, "utf8"), /事前に申請する/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("formalize refuses answers given for an earlier text, and changes nothing", () => {
    const { dir, source, state } = withSavedText(originalText);
    try {
      writeFileSync(source, editedText);
      const before = readFileSync(state, "utf8");
      const result = runCliWithInput("y\n", "formalize", source, "--no-llm");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /保存済みの答えは、前の文章についてのものです/);
      assert.doesNotMatch(result.stdout, /捨てて/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("check on an edited text with --no-llm fails before discarding anything", () => {
    const { dir, source, state } = withSavedText(originalText);
    try {
      writeFileSync(source, editedText);
      const before = readFileSync(state, "utf8");
      const result = runCliWithInput(replies("y"), "check", source, "--no-llm", "--no-lean");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /言語モデルが要ります/);
      assert.match(result.stdout, /文章が、保存したときから変わっています/);
      assert.doesNotMatch(result.stdout, /捨てて/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a cancelled check exits 2, since nothing was verified", () => {
    const { dir, source, state } = withSavedText(originalText);
    try {
      writeFileSync(source, editedText);
      const before = readFileSync(state, "utf8");
      const result = runCliWithInput("n\n", "check", source, "--no-lean");
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stdout, /やめました/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("a state file only finds its source next to itself", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      const inner = path.join(dir, "inner");
      mkdirSync(inner);
      writeFileSync(path.join(dir, "outside.txt"), editedText);
      const saved: unknown = JSON.parse(readFileSync(examplePath("出張規程.tadashi.json"), "utf8"));
      const state = path.join(inner, "r.tadashi.json");
      const escaping = {
        ...Object(saved),
        sourceFile: "../outside.txt",
        sourceDigest: sourceDigest(originalText),
      };
      writeFileSync(state, JSON.stringify(escaping));
      const result = runCli("verify", state, "--no-lean");
      assert.equal(result.status, 1, result.stderr);
      assert.doesNotMatch(result.stdout, /変わっています/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reads a Word file as the same articles as the plain text", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      const source = path.join(dir, "rules.docx");
      copyFileSync(fixturePath("出張規程.docx"), source);
      const result = runCli("ask", source, "--no-llm", "--yes");
      assert.equal(result.status, 0, result.stderr);
      const saved = stateSchema.parse(
        JSON.parse(readFileSync(path.join(dir, "rules.tadashi.json"), "utf8")),
      );
      assert.equal(saved.sourceDigest, sourceDigest(originalText));
      assert.equal(saved.sourceFile, "rules.docx");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses an old Word file and says how to save it instead", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      const source = path.join(dir, "rules.doc");
      writeFileSync(source, "not really a document");
      const result = runCli("ask", source, "--no-llm", "--yes");
      assert.equal(result.status, 2);
      assert.match(
        result.stderr,
        /^エラー: 古い形式の Word のファイル（\.doc）は読めません。.*\.docx/m,
      );
      assert.equal(existsSync(path.join(dir, "rules.tadashi.json")), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("check stops on a document it cannot read instead of reusing saved work", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      copyFileSync(
        examplePath("出張規程-修正版.tadashi.json"),
        path.join(dir, "rules.tadashi.json"),
      );
      const before = readFileSync(path.join(dir, "rules.tadashi.json"), "utf8");
      ["rules.doc", "rules.pdf"].forEach((name) => {
        writeFileSync(path.join(dir, name), "not really a document");
        const result = runCli("check", path.join(dir, name), "--no-llm", "--no-lean", "--yes");
        assert.equal(result.status, 2, name);
        assert.match(result.stderr, /^エラー: .*読めません/m, name);
        assert.doesNotMatch(result.stdout, /矛盾/, name);
        const verified = runCli("verify", path.join(dir, name), "--no-lean");
        assert.equal(verified.status, 0, name);
        assert.match(verified.stdout, /注意: .*読めません.*確かめていません/, name);
      });
      assert.equal(readFileSync(path.join(dir, "rules.tadashi.json"), "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("follows the source file that was last given, when its extension changes", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      copyFileSync(examplePath("出張規程.txt"), path.join(dir, "r.txt"));
      assert.equal(runCli("ask", path.join(dir, "r.txt"), "--no-llm", "--yes").status, 0);
      copyFileSync(examplePath("出張規程.txt"), path.join(dir, "r.md"));
      const result = runCliWithInput(replies("y"), "ask", path.join(dir, "r.md"), "--no-llm");
      assert.equal(result.status, 0, result.stderr);
      const saved: unknown = JSON.parse(readFileSync(path.join(dir, "r.tadashi.json"), "utf8"));
      assert.equal(Object(saved).sourceFile, "r.md");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // A formalization of the edited text, distinct from the saved one, so a stale save cannot pass.
  const editedFormalization = (): unknown =>
    JSON.parse(
      JSON.stringify(loadExample("出張規程.tadashi.json")).replaceAll(
        "事前に申請する",
        "事後に届け出る",
      ),
    );

  const fakeQuestion = {
    id: "q1",
    articles: ["第1条"],
    kind: "missing_subject",
    question: "誰が届け出ますか？",
    options: ["本人", "上司"],
    reason: "誰がするかを確かめられない",
  };

  // The fake claude fails unless the prompt carries the edited article (and, when formalizing,
  // the chosen answer); Windows cannot run the shebang script, so the test using it is skipped.
  const fakeClaudeDir = (): string => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-fake-claude-"));
    const formalization = editedFormalization();
    const script = [
      "#!/usr/bin/env node",
      'if (process.argv.includes("--version")) process.exit(0);',
      "const chunks = [];",
      'process.stdin.on("data", (chunk) => chunks.push(chunk));',
      'process.stdin.on("end", () => {',
      '  const prompt = Buffer.concat(chunks).toString("utf8");',
      '  if (!prompt.includes("事後に届け出る")) process.exit(3);',
      "  const asking = prompt.includes('\"questions\"');",
      '  if (!asking && !prompt.includes("上司")) process.exit(4);',
      '  if (!asking && process.env.FAKE_CLAUDE_FAIL_FORMALIZE === "1") process.exit(5);',
      `  const answer = asking ? { questions: [${JSON.stringify(fakeQuestion)}] } : ${JSON.stringify(formalization)};`,
      "  process.stdout.write(JSON.stringify({ result: JSON.stringify(answer) }));",
      "});",
    ].join("\n");
    writeFileSync(path.join(dir, "claude"), script, { mode: 0o755 });
    return dir;
  };

  it(
    "check through the state file re-asks after an edit, saves the new work, and guards it",
    { skip: process.platform === "win32" ? "the fake claude is a shebang script" : false },
    () => {
      const fake = fakeClaudeDir();
      const { dir, source, state } = withSavedText(originalText);
      const env = { ...childEnv, PATH: `${fake}${path.delimiter}${childEnv.PATH ?? ""}` };
      const run = (input: string, ...args: string[]) =>
        spawnSync(process.execPath, ["--import", "tsx", cli, ...args], {
          encoding: "utf8",
          env,
          input,
        });
      try {
        writeFileSync(source, editedText);
        const rerun = run(
          `y\n2\n${"y\n".repeat(ENOUGH_REPLIES)}`,
          "check",
          state,
          "--llm",
          "claude",
          "--no-lean",
        );
        assert.equal(rerun.status, 1, rerun.stderr);
        const saved: unknown = JSON.parse(readFileSync(state, "utf8"));
        assert.equal(Object(saved).sourceDigest, sourceDigest(editedText));
        const answers: unknown = Object(saved).answers;
        assert.ok(Array.isArray(answers));
        assert.ok(
          answers.some((answer: unknown) => Object(answer).answer === "上司"),
          rerun.stdout,
        );
        assert.deepEqual(Object(saved).formalization, editedFormalization());

        writeFileSync(source, `${editedText}第6条 追加の条文。\n`);
        const warned = run("", "verify", state, "--no-lean");
        assert.equal(warned.status, 1, warned.stderr);
        assert.match(warned.stdout, /注意: 文章が、論理式を作ったときから変わっています/);
        const refused = run("", "check", state, "--llm", "claude", "--no-lean", "--yes");
        assert.equal(refused.status, 2);
        assert.match(refused.stderr, /上書きしないよう止めました/);
      } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(fake, { recursive: true, force: true });
      }
    },
  );

  it("a piped choice number does not count as yes to discarding saved work", () => {
    const { dir, source, state } = withSavedText(originalText);
    try {
      const before = readFileSync(state, "utf8");
      const result = runCliWithInput("1\n", "ask", source, "--no-llm");
      assert.equal(result.status, 2);
      assert.match(result.stdout, /y か n で答えてください/);
      assert.match(result.stdout, /質問からやり直しますか？（論理式は消えたままになります/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it(
    "reports an unreadable source before asking anything, and warns when it only compares",
    { skip: process.platform === "win32" ? "symlinks need extra rights on Windows" : false },
    () => {
      const { dir, source, state } = withSavedText(originalText);
      try {
        rmSync(source);
        symlinkSync(path.basename(source), source);
        const asked = runCliWithInput("", "ask", state, "--no-llm");
        assert.equal(asked.status, 2);
        assert.match(asked.stderr, /文章のファイルを読み込めません/);
        assert.doesNotMatch(asked.stdout, /捨てて/);
        const verified = runCli("verify", state, "--no-lean");
        assert.equal(verified.status, 1, verified.stderr);
        assert.match(verified.stdout, /矛盾 1:/);
        assert.match(verified.stdout, /注意: 文章のファイルを読み込めません.*確かめていません/);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it(
    "reads the source in the folder the OS resolves, even through `link/..`",
    { skip: process.platform === "win32" ? "symlinks need extra rights on Windows" : false },
    () => {
      const { dir, source, state } = withSavedText(originalText);
      try {
        const real = path.join(dir, "b");
        const alias = path.join(dir, "a");
        mkdirSync(path.join(real, "sub"), { recursive: true });
        mkdirSync(alias);
        writeFileSync(path.join(real, path.basename(source)), editedText);
        writeFileSync(path.join(alias, path.basename(source)), originalText);
        writeFileSync(path.join(real, path.basename(state)), readFileSync(state, "utf8"));
        symlinkSync(path.join("..", "b", "sub"), path.join(alias, "link"));
        const aliased = `${alias}${path.sep}link${path.sep}..${path.sep}${path.basename(state)}`;
        const result = runCli("verify", aliased, "--no-lean");
        assert.match(result.stdout, /注意: 文章が、論理式を作ったときから変わっています/);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it(
    "check keeps the new answers on disk when formalizing then fails",
    { skip: process.platform === "win32" ? "the fake claude is a shebang script" : false },
    () => {
      const fake = fakeClaudeDir();
      const { dir, source, state } = withSavedText(originalText);
      const env = {
        ...childEnv,
        PATH: `${fake}${path.delimiter}${childEnv.PATH ?? ""}`,
        FAKE_CLAUDE_FAIL_FORMALIZE: "1",
      };
      try {
        writeFileSync(source, editedText);
        const input = `y\n2\n${"y\n".repeat(ENOUGH_REPLIES)}`;
        const result = spawnSync(
          process.execPath,
          ["--import", "tsx", cli, "check", state, "--llm", "claude", "--no-lean"],
          { encoding: "utf8", env, input },
        );
        assert.equal(result.status, 2, result.stdout);
        const saved: unknown = JSON.parse(readFileSync(state, "utf8"));
        assert.equal(Object(saved).sourceDigest, sourceDigest(editedText));
        assert.equal(Object(saved).formalization, null);
        const answers: unknown = Object(saved).answers;
        assert.ok(Array.isArray(answers));
        assert.ok(answers.some((answer: unknown) => Object(answer).answer === "上司"));
      } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(fake, { recursive: true, force: true });
      }
    },
  );

  it("names a missing state file instead of looking for its text", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-cli-"));
    try {
      const missing = path.join(dir, "no-such.tadashi.json");
      ["verify", "check", "ask"].forEach((command) => {
        const result = runCli(command, missing, "--no-lean", "--no-llm", "--yes");
        assert.equal(result.status, 2, command);
        assert.match(result.stderr, /保存ファイルが見つかりません/, command);
        assert.doesNotMatch(result.stdout, /文章のファイル/, command);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it(
    "formalize records a new source file name too",
    { skip: process.platform === "win32" ? "the fake claude is a shebang script" : false },
    () => {
      const fake = fakeClaudeDir();
      const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-cli-"));
      const env = { ...childEnv, PATH: `${fake}${path.delimiter}${childEnv.PATH ?? ""}` };
      try {
        const chosen = {
          questionId: fakeQuestion.id,
          articles: fakeQuestion.articles,
          question: fakeQuestion.question,
          answer: "上司",
        };
        const state = {
          version: 1,
          sourceFile: "r.txt",
          sourceDigest: sourceDigest(editedText),
          answers: [chosen],
          formalization: null,
        };
        writeFileSync(path.join(dir, "r.tadashi.json"), JSON.stringify(state));
        writeFileSync(path.join(dir, "r.md"), editedText);
        const result = spawnSync(
          process.execPath,
          ["--import", "tsx", cli, "formalize", path.join(dir, "r.md"), "--llm", "claude"],
          { encoding: "utf8", env, input: "y\n".repeat(ENOUGH_REPLIES) },
        );
        assert.equal(result.status, 0, result.stderr);
        const saved: unknown = JSON.parse(readFileSync(path.join(dir, "r.tadashi.json"), "utf8"));
        assert.equal(Object(saved).sourceFile, "r.md");
        assert.deepEqual(Object(saved).formalization, editedFormalization());
      } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(fake, { recursive: true, force: true });
      }
    },
  );

  it(
    "names a state file it cannot read, for either input form",
    { skip: process.platform === "win32" ? "symlinks need extra rights on Windows" : false },
    () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-cli-"));
      try {
        const loop = path.join(dir, "loop.tadashi.json");
        symlinkSync("loop.tadashi.json", loop);
        writeFileSync(path.join(dir, "loop.txt"), originalText);
        [loop, path.join(dir, "loop.txt")].forEach((input) => {
          const result = runCli("ask", input, "--no-llm", "--yes");
          assert.equal(result.status, 2, input);
          assert.match(result.stderr, /保存ファイルを読み込めません/, input);
          assert.doesNotMatch(result.stdout, /曖昧な箇所/, input);
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("check reuses saved work when the text is gone, and stops when it needs the text", () => {
    const { dir, source, state } = withSavedText(originalText);
    try {
      rmSync(source);
      [state, source].forEach((input) => {
        const result = runCli("check", input, "--no-llm", "--no-lean", "--yes");
        assert.equal(result.status, 1, input);
        assert.match(result.stdout, /保存済みの論理式を使います/, input);
        assert.match(result.stdout, /矛盾 1:/, input);
      });
      const saved: unknown = JSON.parse(readFileSync(state, "utf8"));
      writeFileSync(state, JSON.stringify({ ...Object(saved), formalization: null }));
      const answersOnly = runCli("check", state, "--no-llm", "--no-lean", "--yes");
      assert.equal(answersOnly.status, 2);
      assert.match(answersOnly.stderr, /文章のファイルが見つかりません/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
