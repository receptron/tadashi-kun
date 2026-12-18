import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { sourceDigest } from "../src/core/sourceChange.js";
import { MAX_DOCUMENT_BYTES } from "../src/node/readDocument.js";
import {
  countsAfter,
  existingOutputs,
  unreadableDraft,
  writeNewFile,
} from "../src/node/rewriteOutputs.js";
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
      // Windows reports a name under a file as missing, not as ENOTDIR.
      if (process.platform !== "win32")
        await assert.rejects(existingOutputs([path.join(there, "under-a-file")]), {
          code: "ENOTDIR",
        });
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
      const formalization = checkedState().formalization;
      if (formalization === null) throw new Error("the example has a formula");
      save({ formalizing: { formalization, sectionsDone: 1, sectionCount: 2 } });
      assert.equal(await countsAfter(file, text), null);
      save({ sourceDigest: undefined });
      assert.equal(await countsAfter(file, text), null, "no record of which text was checked");
      const unknownPredicate = {
        ...formalization,
        rules: formalization.rules.map((rule) => ({
          ...rule,
          when: [{ predicate: "nowhere", negated: false }],
        })),
      };
      save({ formalization: unknownPredicate });
      assert.equal(await countsAfter(file, text), null, "a formula naming an unknown predicate");
      assert.equal(await countsAfter(path.join(dir, "none.json"), text), null);
    }));

  it("refuses a rewrite the reader would turn away", () => {
    assert.equal(unreadableDraft("第1条 A。\n"), null);
    assert.match(unreadableDraft("%PDF-1.7\n") ?? "", /読み直せない/);
    assert.match(unreadableDraft("\uFEFF第1条 A。\n") ?? "", /読み直せない/);
    assert.match(unreadableDraft("あ".repeat(MAX_DOCUMENT_BYTES / 3 + 1)) ?? "", /大きすぎて/);
  });
});
