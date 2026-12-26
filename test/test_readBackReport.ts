import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ReadBackItem } from "../src/core/readBack.js";
import { describeReadBack, READ_BACK_HEADING } from "../src/core/readBackReport.js";

const item = (line: string, id: string): ReadBackItem => ({
  line,
  readings: [{ id, text: `${id} の読み` }],
});
const first = item("第1条 出張には申請を要する。", "rule1");
const second = item("第2条 日帰りの場合は、申請を要しない。", "rule2");

const report = (overrides: Partial<Parameters<typeof describeReadBack>[0]>): string[] =>
  describeReadBack({
    items: [first, second],
    verdicts: [{ kind: "same" }, { kind: "same" }],
    unmatched: [],
    failures: [],
    ...overrides,
  });

describe("describeReadBack", () => {
  it("says no difference was found only when every line was compared", () => {
    assert.deepEqual(report({}), [
      "",
      READ_BACK_HEADING,
      "  式にした条文について、意味の違いは見つかりませんでした。",
    ]);
  });

  it("shows the line, the difference and the formulas read back", () => {
    assert.deepEqual(
      report({
        verdicts: [{ kind: "same" }, { kind: "different", note: "式では申請を禁じています。" }],
      }).slice(2),
      [
        "  第2条 日帰りの場合は、申請を要しない。",
        "    違い: 式では申請を禁じています。",
        "    rule2: rule2 の読み",
        "  比べた条文 2 件のうち、意味の違いが疑われるもの 1 件、判断できなかったもの 0 件、答えが得られなかったもの 0 件。",
      ],
    );
  });

  it("does not judge the whole when a line was left in doubt or unanswered", () => {
    const doubt = report({
      verdicts: [{ kind: "uncertain", note: "例外が別の条文にある。" }, { kind: "unchecked" }],
    });
    assert.deepEqual(doubt.slice(2), [
      "  第1条 出張には申請を要する。",
      "    判断できない理由: 例外が別の条文にある。",
      "    rule1: rule1 の読み",
      "  比べた条文 2 件のうち、意味の違いが疑われるもの 0 件、判断できなかったもの 1 件、答えが得られなかったもの 1 件。",
      "  確かめきれなかった条文があるため、全体については判断できません。",
    ]);
  });

  it("names the formulas it could not tie to one line, and does not call the rest complete", () => {
    assert.deepEqual(report({ unmatched: ["rule3", "rule4"] }).slice(2), [
      "  比べた条文 2 件のうち、意味の違いが疑われるもの 0 件、判断できなかったもの 0 件、答えが得られなかったもの 0 件。",
      "  確かめきれなかった条文があるため、全体については判断できません。",
      "  どの行から作ったか一つに決められない式 2 個（rule3・rule4）は比べていません。",
    ]);
  });

  it("says when there was nothing to compare, and passes on each failed request", () => {
    assert.deepEqual(
      describeReadBack({ items: [], verdicts: [], unmatched: [], failures: ["接続できません"] }),
      [
        "",
        READ_BACK_HEADING,
        "  読み戻しを確かめられる条文がありませんでした。",
        "  読み戻しを確かめきれませんでした: 接続できません",
      ],
    );
  });

  it("shows control characters from the model or the document as visible marks", () => {
    const lines = report({
      items: [item("第1条 申請\u001b[2J", "rule1"), second],
      verdicts: [{ kind: "different", note: "違う\n二行目\u202e" }, { kind: "same" }],
    });
    assert.equal(lines[2], "  第1条 申請<U+001B>[2J");
    assert.equal(lines[3], "    違い: 違う<U+000A>二行目<U+202E>");
  });
});
