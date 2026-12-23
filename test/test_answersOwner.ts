import assert from "node:assert/strict";
import { copyFileSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { otherDocumentsAnswers, type AnswersOwner } from "../src/core/answersOwner.js";
import { runCli } from "./cliRun.js";
import { inTempDir } from "./cliFakes.js";
import { examplePath, loadExampleState } from "./helpers.js";

const owner = (overrides: Partial<AnswersOwner>): AnswersOwner => ({
  stateName: "規程.tadashi.json",
  savedFor: "規程.md",
  current: "規程.txt",
  savedForExists: true,
  ...overrides,
});

describe("otherDocumentsAnswers", () => {
  it("stops when another document beside it owns the answers, and says how to go on", () => {
    const message = otherDocumentsAnswers(owner({})) ?? "";
    assert.match(message, /^規程\.tadashi\.json は 規程\.md の答えのファイルです/);
    assert.match(message, /規程\.txt を調べると 規程\.md の答えを上書きするので止めました/);
    assert.match(message, /ファイル名を変えて（例: 規程-2\.txt）から実行してください/);
  });

  it("goes on for the same document, however its name is spelled", () => {
    assert.equal(otherDocumentsAnswers(owner({ current: "規程.md" })), null);
    assert.equal(otherDocumentsAnswers(owner({ current: "規程.MD" })), null);
    const decomposed = "ガイド.md".normalize("NFD");
    assert.notEqual(decomposed, "ガイド.md");
    assert.equal(
      otherDocumentsAnswers(owner({ savedFor: "ガイド.md", current: decomposed })),
      null,
    );
  });

  it("goes on when the other document is gone, so a renamed document keeps its answers", () => {
    assert.equal(otherDocumentsAnswers(owner({ savedForExists: false })), null);
  });

  it("goes on when the answers name no document", () => {
    assert.equal(otherDocumentsAnswers(owner({ savedFor: "" })), null);
  });

  it("suggests a new name even without an extension or with a leading dot", () => {
    assert.match(otherDocumentsAnswers(owner({ current: "規程" })) ?? "", /例: 規程-2）/);
    assert.match(otherDocumentsAnswers(owner({ current: ".規程" })) ?? "", /例: \.規程-2）/);
    assert.match(otherDocumentsAnswers(owner({ current: "a.b.txt" })) ?? "", /例: a\.b-2\.txt）/);
  });
});

const copyExample = (dir: string): string => {
  const state = path.join(dir, "e.tadashi.json");
  copyFileSync(examplePath("出張規程.txt"), path.join(dir, "e.txt"));
  writeFileSync(
    state,
    JSON.stringify({ ...loadExampleState("出張規程.tadashi.json"), sourceFile: "e.txt" }),
  );
  return state;
};

describe("a document sharing its answers file with another", () => {
  it("stops before touching the other document's answers", () => {
    inTempDir((dir) => {
      const state = copyExample(dir);
      const before = readFileSync(state, "utf8");
      writeFileSync(path.join(dir, "e.md"), "第1条 出張には、旅費を支給する。\n");
      const result = runCli("check", path.join(dir, "e.md"), "--no-llm", "--yes", "--no-lean");
      assert.equal(result.status, 2, result.stdout);
      assert.match(result.stderr, /e\.tadashi\.json は e\.txt の答えのファイルです/);
      assert.equal(readFileSync(state, "utf8"), before);
    });
  });

  it("goes on when the document the answers were made for is gone", () => {
    inTempDir((dir) => {
      copyExample(dir);
      renameSync(path.join(dir, "e.txt"), path.join(dir, "e.md"));
      const result = runCli("verify", path.join(dir, "e.md"), "--no-lean");
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stdout, /矛盾 1:/);
    });
  });
});
