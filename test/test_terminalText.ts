import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { terminalText } from "../src/core/terminalText.js";

describe("terminalText", () => {
  it("keeps line breaks and tabs, and shows every other control as its code", () => {
    assert.equal(terminalText("一行目\n二行目"), "一行目\n二行目");
    assert.equal(terminalText("a\tb\n"), "a\tb\n");
    assert.equal(terminalText("申請\r\n承認"), "申請<U+000D>\n承認");
    assert.equal(terminalText("a\u001b[2Kb\nc\u202ed"), "a<U+001B>[2Kb\nc<U+202E>d");
    assert.equal(terminalText("\u0085\u0008"), "<U+0085><U+0008>");
  });

  it("leaves text it has already shown, and empty text, as they are", () => {
    const once = terminalText("x\u001by\n\u200fz");
    assert.equal(terminalText(once), once);
    assert.equal(terminalText(""), "");
    assert.equal(terminalText("\n\n"), "\n\n");
  });
});
