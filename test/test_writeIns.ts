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
  it("lists every answer that chose to add something, with its lines and question", () => {
    const lines = writeInLines([
      answer(
        ["第2条"],
        "「速やかに」は、具体的にいつまでですか？",
        "期限を書き足す（例: 3営業日以内）",
      ),
      answer(["第1条"], "「申請する」のは誰ですか？", "社員"),
      answer(
        ["第3条", "第4条"],
        "「原則として」の例外は、どんな場合ですか？",
        "例外を条文に書き足す",
      ),
    ]);
    assert.deepEqual(lines, [
      "",
      WRITE_INS_HEADING,
      "  - [第2条] 「速やかに」は、具体的にいつまでですか？ → 期限を書き足す（例: 3営業日以内）",
      "  - [第3条・第4条] 「原則として」の例外は、どんな場合ですか？ → 例外を条文に書き足す",
    ]);
  });

  it("finds a written-in answer however the option words it", () => {
    [
      "数を書き足す",
      "挙げたもの以外も入る（何が入るかを書き足す）",
      "いいえ、指すものか使う範囲が違う（どう違うかを書き足す）",
      "期限を書き足す必要がある",
      "書き足すが、まだ決めていない",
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
        answer(["第1条"], "？", ""),
      ]),
      [],
    );
  });
});
