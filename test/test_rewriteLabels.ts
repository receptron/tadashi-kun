import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { applyRewrite, type ProposedChange } from "../src/core/rewrite.js";

const change = (article: string, after: string): ProposedChange => ({
  article,
  after,
  reason: "r",
});
const lineOf = (text: string, proposed: ProposedChange): string =>
  applyRewrite(text, [proposed]).text;

describe("a number at the head of the new text", () => {
  it("keeps a reference that starts the text, since no space follows it", () => {
    assert.equal(
      lineOf("第2条 旧。", change("第2条", "第1条に定める場合を除く。")),
      "第2条 第1条に定める場合を除く。",
    );
    assert.equal(
      lineOf("第1条 旧。", change("第1条", "第1条に定める場合を除く。")),
      "第1条 第1条に定める場合を除く。",
    );
  });

  it("drops an echoed item number and an echoed spaced heading", () => {
    assert.equal(lineOf("1. 旧。", change("1.（1行目）", "1. 新。")), "1. 新。");
    assert.equal(lineOf("第 1 条 旧。", change("第1条", "第 1 条 新。")), "第 1 条 新。");
    assert.equal(lineOf("第1条　旧。", change("第1条", "第1条　新。")), "第1条　新。");
  });

  it("keeps a space after the number, so the line reads back with the same label", () => {
    const text = lineOf("1.旧", change("1.（1行目）", "3日以内に出す。"));
    assert.equal(text, "1. 3日以内に出す。");
    assert.equal(splitArticles(text)[0].label, "1.（1行目）");
  });

  it("leaves out a text that would read back as another article", () => {
    const result = applyRewrite("出張規程\n第1条 A。", [change("1行目", "第2条 B。")]);
    assert.equal(result.text, "出張規程\n第1条 A。");
    assert.match(result.skipped[0].why, /番号の読み方が変わって/);
  });

  it("leaves out control characters but keeps a tab", () => {
    const result = applyRewrite("第1条 A。", [change("第1条", "B\u0000。")]);
    assert.match(result.skipped[0].why, /読めない記号/);
    assert.equal(lineOf("第1条 A。", change("第1条", "B\tC。")), "第1条 B\tC。");
  });

  it("maps many blank lines to articles in one pass", () => {
    const text = `${"\n".repeat(20_000)}第1条 A。`;
    assert.equal(lineOf(text, change("第1条", "B。")).endsWith("第1条 B。"), true);
  });
});

describe("a new text that is only a number, or breaks the line", () => {
  it("treats a bare echoed number as an empty text", () => {
    const why = (text: string, proposed: ProposedChange) =>
      applyRewrite(text, [proposed]).skipped[0]?.why;
    assert.equal(why("第1条 原文。", change("第1条", "第1条 ")), "直した文が空です");
    assert.equal(why("1. 旧。", change("1.（1行目）", "1.")), "直した文が空です");
    assert.equal(why("旧。", change("1行目", "1行目")), "直した文が空です");
  });

  it("leaves out line and paragraph separators", () => {
    ["\u2028", "\u2029"].forEach((separator) => {
      const result = applyRewrite("旧。", [change("1行目", `新${separator}次。`)]);
      assert.equal(result.skipped[0]?.why, "直した文が一行に収まっていません");
    });
  });
});

describe("an edit without a reason", () => {
  it("is skipped, as the reader decides from the reason which rule was kept", () => {
    ["", "  ", "\u3000"].forEach((reason) => {
      const result = applyRewrite("第1条 A。", [{ article: "第1条", after: "B。", reason }]);
      assert.equal(result.text, "第1条 A。");
      assert.deepEqual(result.skipped, [{ article: "第1条", why: "直した理由が書かれていません" }]);
    });
  });
});

const skipped = (text: string, article: string, after: string): string | undefined => {
  const result = applyRewrite(text, [change(article, after)]);
  assert.equal(result.text, text, after);
  return result.skipped[0]?.why;
};

const NUMBER_CASES: [string, string, string, string][] = [
  ["第3条 旧。", "第3条", "第 3 条", "直した文が空です"],
  ["第3条 旧。", "第3条", "第3条\u200B", "直した文が空です"],
  ["前\n1. 旧。", "1.（2行目）", "1.（2行目）", "直した文が空です"],
  ["第3条 旧。", "第3条", "第3条 第3条", "直した文で、条文の番号が二重になります"],
  ["第3条 旧。", "第3条", "第 3 条　第3条", "直した文で、条文の番号が二重になります"],
  ["第3条 旧。", "第3条", "第4条", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第3条の2", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第3条第3条", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第3条 第4条", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "①", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第三条", "直した文で、条文の番号が二重になります"],
  ["③ 旧。", "③（1行目）", "③3.5倍とする。", "直した文で、条文の番号が二重になります"],
  ["③ 旧。", "③（1行目）", "③３．５倍とする。", "直した文で、条文の番号が二重になります"],
  ["③ 旧。", "③（1行目）", "③3) 新。", "直した文で、条文の番号が二重になります"],
  ["第3条の2 旧。", "第3条の2", "第三条の二 ① 提出。", "直した文で、条文の番号が二重になります"],
  [
    "第3条の2 旧。",
    "第3条の2",
    "第三条の二 3 日以内に申請。",
    "直した文で、条文の番号が二重になります",
  ],
  ["1. 旧。", "1.（1行目）", "1. 一.3日以内に提出。", "直した文で、条文の番号が二重になります"],
  ["1. 旧。", "1.（1行目）", "1. 1 .3日以内に提出。", "直した文で、条文の番号が二重になります"],
  ["1. 旧。", "1.（1行目）", "1.2行目：新。", "直した文で、条文の番号が二重になります"],
  ["第10000条 旧。", "第10000条", "第一万条 新。", "直した文で、条文の番号が二重になります"],
  ["第0条 旧。", "第0条", "第0万条 新。", "直した文で、条文の番号が二重になります"],
  ["第0条 旧。", "第0条", "第0千万条 新。", "直した文で、条文の番号が二重になります"],
  ["(0) 旧。", "(0)（1行目）", "(0) （零拾万） 新。", "直した文で、条文の番号が二重になります"],
  ["1. 旧。", "1.（1行目）", "1. 01. 3日以内。", "直した文で、条文の番号が二重になります"],
  ["1. 旧。", "1.（1行目）", "1. 1 . 3日以内。", "直した文で、条文の番号が二重になります"],
  ["1. 旧。", "1.（1行目）", "1. 一. 新。", "直した文で、条文の番号が二重になります"],
  ["(1) 旧。", "(1)（1行目）", "(1) （一） 新。", "直した文で、条文の番号が二重になります"],
  ["(1) 旧。", "(1)（1行目）", "(1) （壱） 新。", "直した文で、条文の番号が二重になります"],
  ["(1) 旧。", "(1)（1行目）", "(1) （①） 新。", "直した文で、条文の番号が二重になります"],
  ["③ 旧。", "③（1行目）", "③ ③3日以内。", "直した文で、条文の番号が二重になります"],
  ["第120000条 旧。", "第120000条", "第12万条 新。", "直した文で、条文の番号が二重になります"],
  [
    "第3条 旧。",
    "第3条",
    "新（第２行目）",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  [
    "第3条 旧。",
    "第3条",
    "新（第 ② 行目）",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  [
    "第3条 旧。",
    "第3条",
    "第2行目：新。",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  ["第3条 旧。", "第3条", "第１条ノ２", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第1部", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第１條", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第壹條", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "一億", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第3条 第参条 新。", "直した文で、条文の番号が二重になります"],
  ["第3条 旧。", "第3条", "第3条 第三條 新。", "直した文で、条文の番号が二重になります"],
  ["第3条 旧。", "第3条", "第3条 第③条 新。", "直した文で、条文の番号が二重になります"],
  ["第3条 旧。", "第3条", "第3条 第 0 3 条 新。", "直した文で、条文の番号が二重になります"],
  ["第12条 旧。", "第12条", "第 1 2 条 新。", "直した文で、条文の番号が二重になります"],
  ["第12条 旧。", "第12条", "第一二条 新。", "直した文で、条文の番号が二重になります"],
  ["1. 旧。", "1.（1行目）", "1. 01. 新。", "直した文で、条文の番号が二重になります"],
  ["1. 旧。", "1.（1行目）", "01. 新。", "直した文で、条文の番号が二重になります"],
  ["(1) 旧。", "(1)（1行目）", "（1） （01） 新。", "直した文で、条文の番号が二重になります"],
  [
    "第3条 旧。",
    "第3条",
    "第3条 ２ 行 目 新。",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  [
    "第3条 旧。",
    "第3条",
    "新（①行目）",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  [
    "第3条 旧。",
    "第3条",
    "新（壱行目）",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  [
    "第3条 旧。",
    "第3条",
    "新（一万行目）",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  [
    "第3条 旧。",
    "第3条",
    "2行目：新。",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  [
    "第3条 旧。",
    "第3条",
    "第3条 1行目：新。",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  [
    "第3条 旧。",
    "第3条",
    "三行目",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  ["第3条 旧。", "第3条", "第②号", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第５", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "零", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "一万", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "（壱）", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第3条 第4条の二第一項", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第3条 第三条 新。", "直した文で、条文の番号が二重になります"],
  ["第3条 旧。", "第3条", "第3条 第03条 新。", "直した文で、条文の番号が二重になります"],
  ["第3条の2 旧。", "第3条の2", "第三条の二 新。", "直した文で、条文の番号が二重になります"],
  ["(1) 旧。", "(1)（1行目）", "（1） （ 1 ） 新。", "直した文で、条文の番号が二重になります"],
  ["1. 旧。", "1.（1行目）", "1. 1 . 新。", "直した文で、条文の番号が二重になります"],
  ["第3条 旧。", "第3条", "第 4 条", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第3条 第 4 条", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第 3 条 の 2", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "第3条 第 四 条", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "三", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "（一）", "直した文が条文の番号だけです"],
  [
    "第3条 旧。",
    "第3条",
    "2 行目",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  ["第3条 旧。", "第3条", "第3条 第4条2項", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "の2の2の2", "直した文が条文の番号だけです"],
  ["第3条 旧。", "第3条", "③ ③③", "直した文が条文の番号だけです"],
  ["第5条 旧。", "第5条", "第5条 1.", "直した文が条文の番号だけです"],
  [
    "前\n旧。",
    "2行目",
    "1行目",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  ["前\n1. 旧。", "1.（2行目）", "1. 2.", "直した文が条文の番号だけです"],
  ["前\n1. 旧。", "1.（2行目）", "1. ①", "直した文が条文の番号だけです"],
  ["前\n1. 旧。", "1.（2行目）", "1. (1)", "直した文が条文の番号だけです"],
  ["前\n1. 旧。", "1.（2行目）", "1. 1.旧。", "直した文で、条文の番号が二重になります"],
  ["① 旧。", "①（1行目）", "①①新。", "直した文で、条文の番号が二重になります"],
  ["① 旧。", "①（1行目）", "①3日以内。", "直した文で、条文の番号が二重になります"],
  ["(1) 旧。", "(1)（1行目）", "(1)3日以内。", "直した文で、条文の番号が二重になります"],
  ["1. 旧。", "1.（1行目）", "1.1.新。", "直した文で、条文の番号が二重になります"],
  ["1. 旧。", "1.（1行目）", "1.1. 新。", "直した文で、条文の番号が二重になります"],
  [
    "第3条 旧。",
    "第3条",
    "第1条第2条第4条第5条第6条第7条第8条第9条第10条",
    "直した文が条文の番号だけです",
  ],
  ["1. 旧。", "1.（1行目）", "1. 1.", "直した文で、条文の番号が二重になります"],
  ["第3条 旧。", "第3条", "第3条 第3条 新。", "直した文で、条文の番号が二重になります"],
  [
    "前\n1. 旧。",
    "1.（2行目）",
    "1.（2行目） 1.（2行目） 新。",
    "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています",
  ],
  ["第3条 旧。", "第3条", "第\u200B3条 新。", "直した文の、条文の番号の書き方が読み取れません"],
];

describe("an echoed number, however it is spaced or repeated", () => {
  it("keeps the old clause when only numbers come back, saying why", () => {
    NUMBER_CASES.forEach(([text, article, after, why]) =>
      assert.equal(skipped(text, article, after), why, after),
    );
  });
  it("skips a text holding the clause list's line numbers", () => {
    const why = "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています";
    [
      "1.（2行目）新。",
      "1. （2行目） 新。",
      "1.（1行目） 新。",
      "1. （2 行目） 新。",
      "1. 新（ 2行目 ）",
      "1. 新（二行目）",
    ].forEach((after) => assert.equal(skipped("前\n1. 旧。", "1.（2行目）", after), why, after));
  });
  it("keeps the clause when the listed line comes back unchanged", () => {
    assert.equal(skipped("前\n1. 旧。", "1.（2行目）", "1.（2行目） 旧。"), "もとの文と同じです");
    assert.equal(skipped("前\n旧。", "2行目", "2行目 旧。"), "もとの文と同じです");
    assert.equal(skipped("第3条 旧。", "第3条", "旧。\u200B"), "もとの文と同じです");
  });
  it("writes one number for an echo followed by a text", () => {
    assert.equal(lineOf("第3条 旧。", change("第3条", "第 3 条 新。")), "第3条 新。");
    assert.equal(lineOf("第3条 旧。", change("第3条", "第3条\u200B 新。")), "第3条 新。");
    assert.equal(lineOf("前\n1. 旧。", change("1.（2行目）", "1.（2行目） 新。")), "前\n1. 新。");
    assert.equal(lineOf("前\n旧。", change("2行目", "2行目 新。")), "前\n新。");
  });
});

describe("a line number or a kanji body in the new text", () => {
  it("skips a line number leading the text before a space, and keeps one in a word", () => {
    const why = "直した文に、条文の一覧の行番号（「（2行目）」など）が入っています";
    assert.equal(skipped("前\n旧。", "2行目", "2 行目 新。"), why);
    assert.equal(skipped("第3条 旧。", "第3条", "１行目 新。"), why);
    assert.equal(
      lineOf("第3条 旧。", change("第3条", "1行目の内容を消す。")),
      "第3条 1行目の内容を消す。",
    );
  });
  it("keeps a quantity on a circled item, which is no item number", () => {
    assert.equal(lineOf("③ 旧。", change("③（1行目）", "3.5倍とする。")), "③ 3.5倍とする。");
    assert.equal(lineOf("③ 旧。", change("③（1行目）", "③ 3.5倍とする。")), "③ 3.5倍とする。");
    assert.equal(lineOf("1. 旧。", change("1.（1行目）", "1.1倍とする。")), "1. 1.1倍とする。");
    assert.equal(
      lineOf("第3条の23 旧。", change("第3条の23", "第三条の二 3 日以内。")),
      "第3条の23 第三条の二 3 日以内。",
    );
    assert.equal(lineOf("③ 旧。", change("③（1行目）", "3日以内に提出。")), "③ 3日以内に提出。");
    assert.equal(lineOf("③ 旧。", change("③（1行目）", "３倍とする。")), "③ ３倍とする。");
    assert.equal(lineOf("③ 旧。", change("③（1行目）", "③ 3日以内に提出。")), "③ 3日以内に提出。");
    assert.equal(lineOf("1. 旧。", change("1.（1行目）", "01.5倍とする。")), "1. 01.5倍とする。");
  });
  it("keeps a body written in kanji, such as 削除", () => {
    assert.equal(lineOf("第5条 旧。", change("第5条", "削除")), "第5条 削除");
    assert.equal(
      lineOf("1. 旧。", change("1.（1行目）", "1. 01.5倍とする。")),
      "1. 01.5倍とする。",
    );
    assert.equal(lineOf("1. 旧。", change("1.（1行目）", "1. ① 新。")), "1. ① 新。");
  });
  it("reads full-width digits in an echoed number as the same number", () => {
    assert.equal(lineOf("第3条 旧。", change("第3条", "第３条 新。")), "第3条 新。");
    assert.equal(lineOf("1. 旧。", change("1.（1行目）", "1． 新。")), "1. 新。");
    assert.equal(lineOf("(1) 旧。", change("(1)（1行目）", "（1） 新。")), "(1) 新。");
  });
  it("keeps a reference to the clause's own number, or another, as text", () => {
    assert.equal(
      lineOf("第3条 旧。", change("第3条", "第 3 条に定める額を払う。")),
      "第3条 第 3 条に定める額を払う。",
    );
    assert.equal(
      lineOf("第3条 旧。", change("第3条", "第3条第1項を参照。")),
      "第3条 第3条第1項を参照。",
    );
    assert.equal(lineOf("1. 旧。", change("1.（1行目）", "1.5倍とする。")), "1. 1.5倍とする。");
    assert.equal(
      lineOf("第3条 旧。", change("第3条", "三日以内に申請する。")),
      "第3条 三日以内に申請する。",
    );
    assert.equal(
      lineOf("第3条 旧。", change("第3条", "第1条第2条第3条第4条第5条第6条第7条第8条を参照。")),
      "第3条 第1条第2条第3条第4条第5条第6条第7条第8条を参照。",
    );
  });
});

describe("an edit the echo rule cannot read", () => {
  it("skips a very long run of repeated numbers without failing the other edits", () => {
    const result = applyRewrite("1. 旧。\n第2条 旧。", [
      change("1.（1行目）", `${"1. ".repeat(7500)}新。`),
      change("第2条", "新。"),
    ]);
    assert.equal(result.text, "1. 旧。\n第2条 新。");
    assert.deepEqual(result.skipped, [
      { article: "1.（1行目）", why: "直した文で、条文の番号が二重になります" },
    ]);
  });
  it("reads a long run of digits once, skipping it beside a valid edit", () => {
    // Retried at every position, these took seconds; read once, they take milliseconds.
    const LONG_RUN = 64_000;
    const LIMIT_MS = 2_000;
    const started = performance.now();
    const result = applyRewrite("第1条 旧。\n第2条 旧。\n第3条 旧。", [
      change("第1条", `第${"1".repeat(LONG_RUN)}条`),
      change("第2条", `${"1".repeat(LONG_RUN)}。`),
      change("第3条", "新しい文。"),
    ]);
    assert.ok(performance.now() - started < LIMIT_MS);
    assert.equal(result.text, "第1条 旧。\n第2条 旧。\n第3条 新しい文。");
    assert.deepEqual(
      result.skipped.map((skip) => skip.article),
      ["第1条", "第2条"],
    );
  });
  it("skips a direction override and a text that rereads as another number", () => {
    assert.equal(
      skipped("第3条 旧。", "第3条", "A\u202EB"),
      "直した文に、文字として読めない記号が入っています",
    );
    assert.equal(
      skipped("第3条 旧。", "第3条", "の2 本文。"),
      "直した文では、条文の番号の読み方が変わってしまいます",
    );
  });
});

describe("a text or reason that shows nothing", () => {
  it("skips a new text or a reason made only of invisible characters", () => {
    ["\u200B", " \u2060 ", "\uFEFF"].forEach((invisible) => {
      const blankText = applyRewrite("第1条 A。", [change("第1条", invisible)]);
      assert.deepEqual(blankText.skipped, [{ article: "第1条", why: "直した文が空です" }]);
      const blankReason = applyRewrite("第1条 A。", [
        { article: "第1条", after: "B。", reason: invisible },
      ]);
      assert.deepEqual(blankReason.skipped, [
        { article: "第1条", why: "直した理由が書かれていません" },
      ]);
    });
  });
  it("keeps a visible text that contains a joiner as written", () => {
    assert.equal(lineOf("第1条 A。", change("第1条", "👨\u200D👩 B。")), "第1条 👨\u200D👩 B。");
  });
});

describe("filling an empty heading", () => {
  it("keeps the spaces after the number as the gap", () => {
    assert.equal(lineOf("第1条\u3000\u3000", change("第1条", "新。")), "第1条\u3000\u3000新。");
    assert.equal(lineOf("第1条", change("第1条", "新。")), "第1条 新。");
  });
});
