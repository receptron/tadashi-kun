import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { numberValue } from "../src/core/numberValue.js";

describe("numberValue reads a number written in digits or kanji", () => {
  const cases: [string, string][] = [
    ["3", "3"],
    ["03", "3"],
    ["0", "0"],
    ["三", "3"],
    ["十", "10"],
    ["十二", "12"],
    ["二十", "20"],
    ["二十三", "23"],
    ["百", "100"],
    ["三百五", "305"],
    ["千二百三十四", "1234"],
    ["〇", "0"],
    ["零", "0"],
  ];
  cases.forEach(([written, value]) => {
    it(written, () => assert.equal(numberValue(written), value));
  });
});

describe("numberValue returns anything else as written", () => {
  ["", "三a", "イ", "1.5", "②", "-3"].forEach((written) => {
    it(JSON.stringify(written), () => assert.equal(numberValue(written), written));
  });
  it("never reads two different numbers as the same", () => {
    assert.notEqual(numberValue("十二"), numberValue("二十"));
    assert.notEqual(numberValue("三"), numberValue("三十"));
  });
});
