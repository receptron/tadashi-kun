import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { siblingSourcePath } from "../src/node/sourcePath.js";

describe("siblingSourcePath", () => {
  it("keeps a POSIX folder exactly as written, link/.. included", () => {
    assert.equal(
      siblingSourcePath("a/link/../r.tadashi.json", "r.txt", path.posix, "/w"),
      "a/link/../r.txt",
    );
    assert.equal(siblingSourcePath("r.tadashi.json", "r.txt", path.posix, "/w"), "./r.txt");
    assert.equal(siblingSourcePath("/x/r.tadashi.json", "r.txt", path.posix, "/w"), "/x/r.txt");
  });

  it("keeps a Windows drive-relative state path in the current folder of its drive", () => {
    assert.equal(
      siblingSourcePath("C:r.tadashi.json", "r.txt", path.win32, "C:\\work"),
      "C:\\work\\r.txt",
    );
    assert.equal(
      siblingSourcePath("r.tadashi.json", "r.txt", path.win32, "C:\\work"),
      "C:\\work\\r.txt",
    );
    assert.equal(
      siblingSourcePath("D:\\x\\r.tadashi.json", "r.txt", path.win32, "C:\\work"),
      "D:\\x\\r.txt",
    );
  });

  it("uses only the base name of the stored source file", () => {
    assert.equal(
      siblingSourcePath("a/r.tadashi.json", "../../etc/passwd", path.posix, "/w"),
      "a/passwd",
    );
    assert.equal(
      siblingSourcePath("C:\\a\\r.tadashi.json", "..\\..\\x.txt", path.win32, "C:\\w"),
      "C:\\a\\x.txt",
    );
    assert.equal(
      siblingSourcePath("C:\\a\\r.tadashi.json", "D:x.txt", path.win32, "C:\\w"),
      "C:\\a\\x.txt",
    );
  });
});
