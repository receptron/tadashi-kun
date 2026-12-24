import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { UNFORMALIZED_HEADING } from "../src/core/coverage.js";
import { markdownToReading } from "../src/core/markdownText.js";
import { sourceDigest } from "../src/core/sourceChange.js";
import { stateSchema } from "../src/core/state.js";
import { runCli } from "./cliRun.js";
import { assertInOrder } from "./cliFakes.js";
import { examplePath } from "./helpers.js";

const NAME = "出張規程-修正版";
const TEXT = `出張規程\n${readFileSync(examplePath(`${NAME}.txt`), "utf8")}`;
const LISTED = [UNFORMALIZED_HEADING, "  - 1行目 出張規程"];

// The saved formulas copy every article, so only the title line added here is left unformalized.
const withTitleLine = (extension = "txt"): { dir: string; source: string; state: string } => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
  const source = path.join(dir, `${NAME}.${extension}`);
  const state = path.join(dir, `${NAME}.tadashi.json`);
  writeFileSync(source, TEXT);
  const saved = stateSchema.parse(
    JSON.parse(readFileSync(examplePath(`${NAME}.tadashi.json`), "utf8")),
  );
  const reading = extension === "md" ? markdownToReading(TEXT) : { text: TEXT, layout: null };
  const digest = sourceDigest(reading.text, reading.layout);
  writeFileSync(
    state,
    JSON.stringify({ ...saved, sourceFile: path.basename(source), sourceDigest: digest }),
  );
  return { dir, source, state };
};

describe("tadashi-kun results name the lines no formula copied", () => {
  it("verify lists them at the end of the result", () => {
    const { dir, state } = withTitleLine();
    try {
      const result = runCli("verify", state, "--no-lean");
      assert.equal(result.status, 0, result.stderr);
      assertInOrder(result.stdout, ["矛盾は見つかりませんでした", ...LISTED]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("check with saved formulas lists them too", () => {
    const { dir, source } = withTitleLine();
    try {
      const result = runCli("check", source, "--no-llm", "--no-lean", "--yes");
      assert.equal(result.status, 0, result.stderr);
      assertInOrder(result.stdout, ["保存済みの論理式を使います", ...LISTED]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("verify lists nothing when the text changed after the formulas were made", () => {
    const { dir, source, state } = withTitleLine();
    try {
      writeFileSync(source, `${TEXT}第6条 精算する。\n`);
      const result = runCli("verify", state, "--no-lean");
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /注意: 文章か並び方が、論理式を作ったときから変わっています/);
      assert.equal(result.stdout.includes("式にしなかった条文"), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("verify on a Markdown file lists them, and lists nothing once only the layout changed", () => {
    const { dir, source, state } = withTitleLine("md");
    try {
      const same = runCli("verify", state, "--no-lean");
      assert.equal(same.status, 0, same.stderr);
      assertInOrder(same.stdout, ["矛盾は見つかりませんでした", ...LISTED]);
      writeFileSync(source, TEXT.replace(/\n/g, "\n\n"));
      const moved = runCli("verify", state, "--no-lean");
      assert.equal(moved.status, 0, moved.stderr);
      assert.match(moved.stdout, /注意: 文章か並び方が、論理式を作ったときから変わっています/);
      assert.equal(moved.stdout.includes("式にしなかった条文"), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
