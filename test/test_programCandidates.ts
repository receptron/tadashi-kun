import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { programCandidates } from "../src/core/programCandidates.js";

describe("programCandidates", () => {
  it("tries each entry in order, as written", () => {
    assert.deepEqual(programCandidates("codex", "bin:/usr/bin:link/../tools"), [
      "bin/codex",
      "/usr/bin/codex",
      "link/../tools/codex",
    ]);
  });

  it("reads every empty entry as the folder the search starts in", () => {
    assert.deepEqual(programCandidates("codex", ":/a::/b:"), [
      "./codex",
      "/a/codex",
      "./codex",
      "/b/codex",
      "./codex",
    ]);
    assert.deepEqual(programCandidates("codex", ""), ["./codex"]);
  });
});
