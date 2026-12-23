import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { WRITE_IN_OPTIONS, WRITE_INS_HEADING, writeInLines } from "../src/core/writeIns.js";
import type { Answer } from "../src/core/state.js";

const answer = (articles: string[], question: string, text: string): Answer => ({
  questionId: "q1",
  articles,
  question,
  answer: text,
});

// Answers that do not choose to add text, and free text, left out on purpose: whether it says yes
// or no cannot be told from the words.
const NOT_WRITE_INS = [
  "期限を書き足す",
  "書き足します",
  "例外を書き足す必要はない。期限を書き足す",
  "現状維持。却下した案：期限を書き足す",
  "期限は決めない（目安でよい）",
  "書き足す必要はない",
  "期限を書き足すつもりはない",
  "書き足す必要はありません",
  "書き足すのは不要",
  "期限を書き足す必要なし",
  "期限を書き足すしかない",
  "期限を書き足す必要がある",
  "期限を書き足す 必要はない",
  "期限を書き足す、という対応は不要です",
  "期限を書き足す、例外は書き足さない",
  "期限を書き足すことにする",
  "期限の明記（期限を書き足す）は不要です",
  "期限を書き足す（例: 3営業日以内）必要はありません",
  "期限を書き足す。例外を書き足す必要はない",
  "期限は書き足さない（却下した案：期限を書き足す）",
  "期限を書き足す（この案は却下）",
  "期限を書き足す（例: 5日以内）",
  "",
];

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

  it("lists an offered option with spaces around it", () => {
    assert.equal(writeInLines([answer(["第1条"], "？", " 数を書き足す ")]).length, 3);
  });

  it("lists every option tadashi-kun itself offers for adding text", () => {
    assert.equal(WRITE_IN_OPTIONS.size, 7);
    WRITE_IN_OPTIONS.forEach((option) => {
      assert.equal(writeInLines([answer(["第1条"], "？", option)]).length, 3, option);
    });
  });

  it("names the whole text when the answer is about no one line", () => {
    assert.deepEqual(writeInLines([answer([], "対象は？", "条件を書き足す")]).slice(2), [
      "  - [文章全体] 対象は？ → 条件を書き足す",
    ]);
  });

  it("prints nothing when no answer adds anything", () => {
    assert.deepEqual(writeInLines([]), []);
    assert.deepEqual(
      writeInLines([...NOT_WRITE_INS.map((text) => answer(["第1条"], "？", text))]),
      [],
    );
  });
});
