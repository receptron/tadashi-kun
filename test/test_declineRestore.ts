import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { textToRestore, type DeclineFiles } from "../src/core/declineRestore.js";

const wrote: DeclineFiles = { before: "old", lastWritten: "new", current: "new", choicesMade: 0 };

describe("textToRestore", () => {
  it("puts the start back when this run wrote the file and nothing was answered", () => {
    assert.equal(textToRestore(wrote), "old");
  });

  it("leaves the file when this run wrote nothing", () => {
    assert.equal(textToRestore({ ...wrote, lastWritten: null, current: "old" }), null);
    assert.equal(textToRestore({ ...wrote, lastWritten: null, current: null }), null);
  });

  it("leaves the file when someone changed it after this run's last write", () => {
    assert.equal(textToRestore({ ...wrote, current: "edited" }), null);
    assert.equal(textToRestore({ ...wrote, current: null }), null);
  });

  it("keeps answers made in this run", () => {
    assert.equal(textToRestore({ ...wrote, choicesMade: 1 }), null);
  });

  it("does not create a file that was not there at the start", () => {
    assert.equal(textToRestore({ ...wrote, before: null }), null);
  });

  it("restores even when the start and the last write are the same text", () => {
    assert.equal(textToRestore({ ...wrote, lastWritten: "old", current: "old" }), "old");
  });
});
