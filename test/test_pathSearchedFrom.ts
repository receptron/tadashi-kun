import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { posixPathSearchedFrom } from "../src/core/pathSearchedFrom.js";

const from = (pathValue: string): string | null => posixPathSearchedFrom(pathValue, "/work");

describe("posixPathSearchedFrom", () => {
  it("keeps absolute entries as they are", () => {
    assert.equal(from("/usr/bin:/bin"), "/usr/bin:/bin");
  });

  it("puts the folder in front of a relative entry", () => {
    assert.equal(from("bin:/usr/bin:./tools"), "/work/bin:/usr/bin:/work/./tools");
  });

  it("keeps .. for the system to follow, rather than resolving it", () => {
    assert.equal(from("link/../bin"), "/work/link/../bin");
  });

  it("reads an empty entry as the folder, wherever it is", () => {
    assert.equal(from(":/usr/bin:"), "/work:/usr/bin:/work");
    assert.equal(from(""), "/work");
  });

  it("writes the root folder without a doubled slash", () => {
    assert.equal(posixPathSearchedFrom("bin:", "/"), "/bin:/");
  });

  it("gives up on a folder holding a colon when an entry would need it", () => {
    assert.equal(posixPathSearchedFrom("bin:/usr/bin", "/work:a"), null);
    assert.equal(posixPathSearchedFrom("/usr/bin:", "/work:a"), null);
    assert.equal(posixPathSearchedFrom("/usr/bin:/bin", "/work:a"), "/usr/bin:/bin");
  });
});
