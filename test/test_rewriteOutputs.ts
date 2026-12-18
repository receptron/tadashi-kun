import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { sourceDigest } from "../src/core/sourceChange.js";
import { countsAfter, existingOutputs, writeNewFile } from "../src/node/rewriteOutputs.js";
import { checkedState } from "./rewriteCliRun.js";

const inTemporaryFolder = async (body: (dir: string) => Promise<void>): Promise<void> => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-kun-outputs-"));
  try {
    await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

describe("rewrite outputs", () => {
  it("lists only the outputs that are there, and never writes over a new name", () =>
    inTemporaryFolder(async (dir) => {
      const there = path.join(dir, "a.txt");
      writeFileSync(there, "手で直した\n");
      assert.deepEqual(await existingOutputs([there, path.join(dir, "b.txt")]), [there]);
      await assert.rejects(writeNewFile(there, "new"), { code: "EEXIST" });
    }));

  it("counts only a finished check of exactly this rewrite", () =>
    inTemporaryFolder(async (dir) => {
      const file = path.join(dir, "a.書き直し案.tadashi.json");
      const text = "第1条 A。\n";
      const save = (overrides: object) =>
        writeFileSync(
          file,
          JSON.stringify(checkedState({ sourceDigest: sourceDigest(text), ...overrides })),
        );
      save({});
      assert.deepEqual(await countsAfter(file, text), { questions: 3, conflicts: 1 });
      save({ sourceDigest: sourceDigest("第1条 B。\n") });
      assert.equal(await countsAfter(file, text), null);
      save({ progress: { questions: [], sectionsRead: 0, sectionCount: 1, byModel: true } });
      assert.equal(await countsAfter(file, text), null);
      assert.equal(await countsAfter(path.join(dir, "none.json"), text), null);
    }));
});
