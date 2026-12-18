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
    ["一二", "12"],
    ["1二", "12"],
    ["0 3", "3"],
    ["参", "3"],
    ["壹", "1"],
    ["拾", "10"],
    ["一万二千", "12000"],
    ["一億", "100000000"],
    ["12万", "120000"],
    ["0万", "0"],
    ["0千万", "0"],
    ["零拾万", "0"],
    ["0百億", "0"],
    ["0千0万", "0"],
    ["千万", "10000000"],
    ["零億", "0"],
    ["一億零万", "100000000"],
    ["十万", "100000"],
    ["一億二千万", "120000000"],
    ["十二万三千四百五十六", "123456"],
    ["万", "10000"],
    ["②", "2"],
    ["⑳", "20"],
    ["9007199254740993", "9007199254740993"],
  ];
  cases.forEach(([written, value]) => {
    it(written, () => assert.equal(numberValue(written), value));
  });
});

describe("numberValue returns anything else as written", () => {
  ["", "三a", "イ", "1.5", "-3", "㉑", "②②"].forEach((written) => {
    it(JSON.stringify(written), () => assert.equal(numberValue(written), written));
  });
  it("never reads two different numbers as the same", () => {
    assert.notEqual(numberValue("十二"), numberValue("二十"));
    assert.notEqual(numberValue("三"), numberValue("三十"));
    assert.notEqual(numberValue("12万"), numberValue("2万"));
    assert.notEqual(numberValue("9007199254740992"), numberValue("9007199254740993"));
  });
});
