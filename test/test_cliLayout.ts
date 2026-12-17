import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { markdownToReading } from "../src/core/markdownText.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { stateSchema } from "../src/core/state.js";
import { runCli, runCliWithInput } from "./cliRun.js";
import { examplePath } from "./helpers.js";

const originalText = readFileSync(examplePath("出張規程.txt"), "utf8");

describe("tadashi-kun on the same text in another layout", () => {
  it("check notices a table split in two, though the text read is the same", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      const source = path.join(dir, "rules.md");
      const top = "第1条 出張は申請する。\n\n| 国内 | 許可 |\n|---|---|\n| 出張 | ☑ |\n";
      writeFileSync(source, `${top}| 海外 | 禁止 |\n`);
      assert.equal(runCli("ask", source, "--no-llm", "--yes").status, 0);
      const unchanged = runCli("check", source, "--no-llm", "--no-lean", "--yes");
      assert.doesNotMatch(unchanged.stdout, /変わっています/);
      writeFileSync(source, `${top}\n| 海外 | 禁止 |\n|---|---|\n`);
      const result = runCli("check", source, "--no-llm", "--no-lean", "--yes");
      assert.match(result.stdout, /文章か並び方が、保存したときから変わっています/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("formalize refuses answers saved in another layout of the same text", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      const source = path.join(dir, "出張規程.md");
      const state = path.join(dir, "出張規程.tadashi.json");
      copyFileSync(examplePath("出張規程.tadashi.json"), state);
      writeFileSync(source, originalText.replace(/\n/g, "\n\n"));
      const { text, layout } = markdownToReading(originalText);
      const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      const sourceFile = "出張規程.md";
      const before = JSON.stringify({
        ...saved,
        sourceFile,
        sourceDigest: sourceDigest(text, layout),
      });
      writeFileSync(state, before);
      const result = runCliWithInput("y\n", "formalize", source, "--no-llm");
      assert.equal(result.status, 2);
      assert.match(result.stderr, /保存済みの答えは、前の文章についてのものです/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("tadashi-kun verify on the same text in another layout", () => {
  it("verify warns when only the layout changed, and leaves the saved answers alone", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      const source = path.join(dir, "出張規程.md");
      const state = path.join(dir, "出張規程.tadashi.json");
      const { text, layout } = markdownToReading(originalText);
      const saved = stateSchema.parse(
        JSON.parse(readFileSync(examplePath("出張規程.tadashi.json"), "utf8")),
      );
      const before = JSON.stringify({
        ...saved,
        sourceFile: "出張規程.md",
        sourceDigest: sourceDigest(text, layout),
      });
      writeFileSync(state, before);
      writeFileSync(source, originalText);
      const same = runCli("verify", state, "--no-lean");
      assert.doesNotMatch(same.stdout, /変わっています/);
      writeFileSync(source, originalText.replace(/\n/g, "\n\n"));
      const result = runCli("verify", state, "--no-lean");
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stdout, /注意: 文章か並び方が、論理式を作ったときから変わっています/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
