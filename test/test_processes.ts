import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { recordedPid } from "./processes.js";

describe("recordedPid", () => {
  it("reads a pid only when it names one process, never a group", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "tadashi-pid-"));
    const file = path.join(dir, "pid");
    try {
      assert.equal(recordedPid(file), null);
      const cases: [string, number | null][] = [
        ["", null],
        ["0", null],
        ["-1", null],
        ["1.5", null],
        ["12a", null],
        ["123", 123],
        [" 4567\n", 4567],
      ];
      cases.forEach(([written, pid]) => {
        writeFileSync(file, written);
        assert.equal(recordedPid(file), pid, JSON.stringify(written));
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
