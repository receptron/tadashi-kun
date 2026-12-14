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
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { examplePath } from "./helpers.js";

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "node", "cli.ts");

// No credentials reach the child, so a test can never call a real language model.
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
    writeFileSync(copy.state, JSON.stringify({ ...Object(saved), sourceText: savedText }));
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
      assert.equal(Object(saved).sourceText, originalText);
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
      const escaping = { ...Object(saved), sourceFile: "../outside.txt", sourceText: originalText };
      writeFileSync(state, JSON.stringify(escaping));
      const result = runCli("verify", state, "--no-lean");
      assert.equal(result.status, 1, result.stderr);
      assert.doesNotMatch(result.stdout, /変わっています/);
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
});
