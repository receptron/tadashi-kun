import assert from "node:assert/strict";
import { copyFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { inTempDir } from "./cliFakes.js";
import { runCli } from "./cliRun.js";

const examplesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "examples");
const NAME = "出張規程-修正版";
const HEADING = "条件つきの規則を二つずつ組み合わせた場面";

// The bundled corrected example has no conflict, yet a day trip that was approved needs both a
// prior application (rule2) and none (rule3): a clash only the scene of the two rules shows.
const checkSaved = (...options: string[]) => {
  let result: ReturnType<typeof runCli> | undefined;
  inTempDir((dir) => {
    [".txt", ".tadashi.json"].forEach((suffix) =>
      copyFileSync(path.join(examplesDir, `${NAME}${suffix}`), path.join(dir, `${NAME}${suffix}`)),
    );
    result = runCli(
      "check",
      path.join(dir, `${NAME}.tadashi.json`),
      "--no-llm",
      "--no-lean",
      ...options,
    );
  });
  assert.ok(result !== undefined);
  return result;
};

describe("check --pairs", () => {
  it("warns about the pair of rules and keeps the exit code of a clean check", () => {
    const result = checkSaved("--pairs");
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      new RegExp(`${HEADING}[^\\n]*\\n  組 1: rule2 と rule3 が同時に効く場面`),
    );
  });

  it("says nothing about pairs without the option", () => {
    const result = checkSaved();
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, new RegExp(HEADING));
  });
});
