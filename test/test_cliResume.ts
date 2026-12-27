import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { stateSchema } from "../src/core/state.js";
import { replies, runCli, runCliWithInput } from "./cliRun.js";
import { examplePath } from "./helpers.js";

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
      assert.deepEqual(readdirSync(dir).sort(), ["r.tadashi.json", "r.txt"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("questions stopped partway, with saved permissions", () => {
  it("keeps the permissions through every save of the questions, to the end", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      const source = path.join(dir, "r.txt");
      const state = path.join(dir, "r.tadashi.json");
      copyFileSync(examplePath("出張規程.txt"), source);
      assert.equal(runCliWithInput("1\n", "ask", source, "--no-llm").status, 2);
      const seeded = { version: 1, basisDigest: "seeded", predicates: [], permissions: [] };
      const partial: unknown = JSON.parse(readFileSync(state, "utf8"));
      assert.ok(typeof partial === "object" && partial !== null);
      writeFileSync(state, JSON.stringify({ ...partial, permissions: seeded }));
      const stoppedAgain = runCliWithInput("y\n1\n", "ask", source, "--no-llm");
      assert.equal(stoppedAgain.status, 2, stoppedAgain.stdout);
      const midway = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.equal(midway.answers.length, 2);
      assert.deepEqual(midway.permissions, seeded);
      const resumed = runCliWithInput(replies("y"), "ask", source, "--no-llm");
      assert.equal(resumed.status, 0, resumed.stderr);
      const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.equal(saved.progress, undefined);
      assert.deepEqual(saved.permissions, seeded);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("questions stopped partway, continued with --yes", () => {
  it("keeps the answer already given and answers only the rest with the first choice", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    try {
      const source = path.join(dir, "r.txt");
      const state = path.join(dir, "r.tadashi.json");
      copyFileSync(examplePath("出張規程.txt"), source);
      assert.equal(runCliWithInput("2\n", "ask", source, "--no-llm").status, 2);
      const [given] = stateSchema.parse(JSON.parse(readFileSync(state, "utf8"))).answers;
      const resumed = runCli("ask", source, "--no-llm", "--yes");
      assert.equal(resumed.status, 0, resumed.stderr);
      assert.match(resumed.stdout, /（1 問は答え済みです）/);
      const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
      assert.deepEqual(saved.answers[0], given);
      assert.equal(saved.answers.length, 6);
      assert.equal(saved.progress, undefined);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("questions half made by the model, then asked for without it", () => {
  const firstModelSave = (): { dir: string; source: string; state: string } => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-test-"));
    const source = path.join(dir, "r.txt");
    const state = path.join(dir, "r.tadashi.json");
    copyFileSync(examplePath("出張規程.txt"), source);
    const stopped = runCliWithInput("1\n", "ask", source, "--no-llm");
    assert.equal(stopped.status, 2, stopped.stdout);
    const saved = stateSchema.parse(JSON.parse(readFileSync(state, "utf8")));
    const progress = { questions: [], sectionsRead: 1, sectionCount: 2, byModel: true };
    writeFileSync(state, JSON.stringify({ ...saved, answers: [], progress }));
    return { dir, source, state };
  };

  it("stops under --yes instead of replacing them, and leaves the file as it was", () => {
    const { dir, source, state } = firstModelSave();
    try {
      const before = readFileSync(state, "utf8");
      const result = runCli("ask", source, "--no-llm", "--yes");
      assert.notEqual(result.status, 0);
      assert.match(result.stdout + result.stderr, /作りかけの質問（2 区切りのうち 1 区切り分）/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("leaves the file as it was when the person declines to discard them", () => {
    const { dir, source, state } = firstModelSave();
    try {
      const before = readFileSync(state, "utf8");
      const result = runCliWithInput(replies("n"), "ask", source, "--no-llm");
      assert.match(result.stdout, /作りかけの質問/);
      assert.equal(readFileSync(state, "utf8"), before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
