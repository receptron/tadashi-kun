import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { besidePath } from "../src/node/besidePath.js";

describe("besidePath on POSIX", () => {
  const beside = (file: string): string => besidePath(file, ".abc", "linux");

  it("keeps the folder exactly as written", () => {
    assert.equal(beside("/a/b/r.json"), "/a/b/.abc");
    assert.equal(beside("r.json"), "./.abc");
    assert.equal(beside("/r.json"), "/.abc");
    assert.equal(beside("a/link/../r.json"), "a/link/../.abc");
  });

  it("treats a colon as part of a folder name, not as a drive", () => {
    assert.equal(beside("/home/private:/r.json"), "/home/private:/.abc");
    assert.equal(beside("c:/r.json"), "c:/.abc");
    assert.equal(beside("private:/r.json"), "private:/.abc");
  });
});

describe("besidePath on Windows", () => {
  const beside = (file: string): string => besidePath(file, ".abc", "win32");

  it("keeps drive-relative and absolute forms", () => {
    assert.equal(beside("C:r.json"), "C:.abc");
    assert.equal(beside("C:\\a\\r.json"), "C:\\a\\.abc");
    assert.equal(beside("C:\\r.json"), "C:\\.abc");
    assert.equal(beside("r.json"), ".abc");
  });
});
