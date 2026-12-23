import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isInsideQuote,
  isStrayClose,
  NO_QUOTE,
  quoteStates,
  quoteStatesAtLineStarts,
} from "../src/core/quoteScan.js";

const insideAfter = (text: string): boolean => isInsideQuote(quoteStates(text, NO_QUOTE).end);

describe("quote scan", () => {
  it("closes every kind of quotation it opens", () => {
    [
      "「申請」",
      "『申請』",
      "“申請”",
      "｢申請｣",
      "〝申請〟",
      "《申請》",
      "〈申請〉",
      "【申請】",
      "［申請］",
      "〔申請〕",
      "[申請]",
      "{申請}",
      "｛申請｝",
      '"申請"',
      "＂申請＂",
      "「『申請』」",
      "‘申請’",
      "〖申請〗",
      "«申請»",
    ].forEach((text) => assert.equal(insideAfter(text), false, text));
    [
      "「申請",
      "『申請",
      "“申請",
      "｢申請",
      "〝申請",
      "《申請",
      "〈申請",
      "【申請",
      "［申請",
      "〔申請",
      "[申請",
      "{申請",
      "｛申請",
      "＂申請",
      '"申請',
      "「『申請』",
      "『閉じ角括弧「]」を",
      "『申請」",
      "‘申請",
      "〖申請",
      "«Don’t",
      "〖申請「",
      '＂申請"',
      '"申請＂',
    ].forEach((text) => assert.equal(insideAfter(text), true, text));
  });
});

describe("quote scan inside a quotation", () => {
  it("reads the other kind of quotation mark inside a quotation as plain text", () => {
    assert.equal(insideAfter('入力欄に「"」を入力する。'), false);
    assert.equal(insideAfter('画面に"「"と表示する。'), false);
    assert.equal(insideAfter('画面に"「申請」"と表示する。'), false);
  });

  it("tells a closing mark that closes nothing from one that closes a quotation", () => {
    const strayAt = (text: string): number[] => {
      const { before } = quoteStates(text, NO_QUOTE);
      return text
        .split("")
        .flatMap((_unit, at) => (isStrayClose(text, at, before[at]) ? [at] : []));
    };
    assert.deepEqual(strayAt("証明書」と表示する。"), [3]);
    assert.deepEqual(strayAt("説明』と“"), [2]);
    assert.deepEqual(strayAt("「証明書」と表示する。"), []);
    assert.deepEqual(strayAt("説明。’と表示する。"), [3]);
    assert.deepEqual(strayAt("Don’t"), []);
    assert.deepEqual(strayAt('"」"'), []);
  });

  it("carries an open quotation to the start of the next lines", () => {
    const opened = quoteStatesAtLineStarts(["説明『用語", "「管理者」とは", "以上』", "次"]).map(
      isInsideQuote,
    );
    assert.deepEqual(opened, [false, true, true, false]);
  });
});
