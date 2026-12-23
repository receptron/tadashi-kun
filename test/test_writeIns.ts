import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WRITE_INS_HEADING, writeInLines } from "../src/core/writeIns.js";
import type { Answer } from "../src/core/state.js";

const answer = (articles: string[], question: string, text: string): Answer => ({
  questionId: "q1",
  articles,
  question,
  answer: text,
});

describe("writeInLines", () => {
  it("lists every answer that chose to add something in the saved order, with its lines and question", () => {
    const lines = writeInLines([
      answer(
        ["第3条", "第4条"],
        "「原則として」の例外は、どんな場合ですか？",
        "例外を条文に書き足す",
      ),
      answer(["第1条"], "「申請する」のは誰ですか？", "社員"),
      answer(
        ["第2条"],
        "「速やかに」は、具体的にいつまでですか？",
        "期限を書き足す（例: 3営業日以内）",
      ),
    ]);
    assert.deepEqual(lines, [
      "",
      WRITE_INS_HEADING,
      "  - [第3条・第4条] 「原則として」の例外は、どんな場合ですか？ → 例外を条文に書き足す",
      "  - [第2条] 「速やかに」は、具体的にいつまでですか？ → 期限を書き足す（例: 3営業日以内）",
    ]);
  });

  it("finds a written-in answer however the option words it", () => {
    [
      "数を書き足す",
      "挙げたもの以外も入る（何が入るかを書き足す）",
      "いいえ、指すものか使う範囲が違う（どう違うかを書き足す）",
      "期限を書き足す。例外を書き足す必要はない",
      "例外を書き足す必要はない。期限を書き足す",
      "書き足します",
    ].forEach((text) => {
      assert.equal(writeInLines([answer(["第1条"], "？", text)]).length, 3, text);
    });
  });

  it("prints nothing when no answer adds anything", () => {
    assert.deepEqual(writeInLines([]), []);
    assert.deepEqual(
      writeInLines([
        answer(["第1条"], "？", "期限は決めない（目安でよい）"),
        answer(["第1条"], "？", "書き足す必要はない"),
        answer(["第1条"], "？", "期限を書き足すつもりはない"),
        answer(["第1条"], "？", "書き足す必要はありません"),
        answer(["第1条"], "？", "書き足すのは不要"),
        answer(["第1条"], "？", "期限を書き足す必要なし"),
        // Left out on purpose: free text going on after 書き足す is not read for yes or no.
        answer(["第1条"], "？", "期限を書き足すしかない"),
        answer(["第1条"], "？", "期限を書き足す必要がある"),
        answer(["第1条"], "？", "期限を書き足す 必要はない"),
        answer(["第1条"], "？", "期限を書き足す、という対応は不要です"),
        answer(["第1条"], "？", "期限を書き足す、例外は書き足さない"),
        answer(["第1条"], "？", "期限を書き足すことにする"),
        answer(["第1条"], "？", ""),
      ]),
      [],
    );
  });
});
