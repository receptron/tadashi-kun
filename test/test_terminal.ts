import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createTerminalIo } from "../src/node/terminal.js";

describe("createTerminalIo with --yes", () => {
  it("picks the first choice, and refuses a question that offers none", async () => {
    const { io, close } = createTerminalIo(true);
    try {
      assert.equal(await io.choose("q", ["a", "b"]), "a");
      await assert.rejects(io.choose("q", []), /答えの候補がない質問/);
    } finally {
      close();
    }
  });
});
