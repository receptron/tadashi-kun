import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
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

const runCli = (...args: string[]) =>
  spawnSync(process.execPath, ["--import", "tsx", cli, ...args], { encoding: "utf8" });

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
      const result = runCli("check", source, "--no-llm", "--no-lean", "--yes");
      assert.equal(result.status, 2);
      assert.match(result.stdout, /文章が、保存済みの答えと論理式を作ったときから変わっています/);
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
});
