import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { sourceDigest } from "../src/core/sourceChange.js";
import { stateSchema } from "../src/core/state.js";
import { runCli } from "./cliRun.js";
import { assertInOrder } from "./cliFakes.js";
import { examplePath } from "./helpers.js";

const NAME = "出張規程-修正版";
const TEXT = `出張規程\n${readFileSync(examplePath(`${NAME}.txt`), "utf8")}`;
const LISTED = ["式にしなかった条文（ここは調べていません）:", "  - 1行目 出張規程"];

// The saved formulas copy every article, so only the title line added here is left unformalized.
const withTitleLine = (): { dir: string; source: string; state: string } => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
  const source = path.join(dir, `${NAME}.txt`);
  const state = path.join(dir, `${NAME}.tadashi.json`);
  writeFileSync(source, TEXT);
  const saved = stateSchema.parse(
    JSON.parse(readFileSync(examplePath(`${NAME}.tadashi.json`), "utf8")),
  );
  writeFileSync(state, JSON.stringify({ ...saved, sourceDigest: sourceDigest(TEXT) }));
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
      assert.equal(result.stdout.includes("式にしなかった条文"), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
