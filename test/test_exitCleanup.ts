import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const module = pathToFileURL(
  path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "node", "exitCleanup.ts"),
).href;

// Exits as the CLI does on Ctrl+C at a question, with the folder registered (and maybe released).
const exitWith = (folder: string, release: boolean): number | null =>
  spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--input-type=module",
      "-e",
      [
        `import { removeOnExit } from ${JSON.stringify(module)};`,
        `const release = removeOnExit(${JSON.stringify(folder)});`,
        release ? "release();" : "",
        "process.exit(130);",
      ].join("\n"),
    ],
    { encoding: "utf8" },
  ).status;

describe("removeOnExit", () => {
  it("removes the folder when the process exits early", () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), "tadashi-exit-"));
    writeFileSync(path.join(folder, "answer.json"), "{}");
    try {
      assert.equal(exitWith(folder, false), 130);
      assert.equal(existsSync(folder), false);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("leaves the folder alone once released", () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), "tadashi-exit-"));
    try {
      assert.equal(exitWith(folder, true), 130);
      assert.equal(existsSync(folder), true);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
