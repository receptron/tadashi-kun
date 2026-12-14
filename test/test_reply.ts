import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseYesNo } from "../src/core/reply.js";

describe("parseYesNo", () => {
  it("takes an empty reply as the default yes", () => {
    assert.equal(parseYesNo(""), true);
    assert.equal(parseYesNo("   "), true);
  });

  it("accepts explicit yes and no in either language and case", () => {
    ["y", "Y", "yes", "YES", " はい "].forEach((reply) => assert.equal(parseYesNo(reply), true));
    ["n", "N", "no", "No", "いいえ"].forEach((reply) => assert.equal(parseYesNo(reply), false));
  });

  it("refuses anything else, including a choice number or a word starting with n", () => {
    ["1", "2", "0", "nope", "never", "yess", "ok", "はいはい", "x"].forEach((reply) =>
      assert.equal(parseYesNo(reply), null, reply),
    );
  });
});
