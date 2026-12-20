import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles, type Article } from "../src/core/articles.js";
import { carryOver, type SavedWork } from "../src/core/carryOver.js";
import { unformalizedArticles } from "../src/core/coverage.js";
import { lineMarks } from "../src/core/lineMarks.js";
import type { Formalization, Rule } from "../src/core/schema.js";
import { lit } from "./helpers.js";

const ruleOf = (article: Article, index: number): Rule => ({
  id: `rule${index + 1}`,
  article: article.label,
  source: `${article.label} ${article.text}`,
  when: [],
  then: { kind: "all", literals: [lit(`P${index + 1}`)] },
});

// One rule per line, its source written with the line's number, and no answers.
const savedFor = (text: string): SavedWork => {
  const articles = splitArticles(text);
  const formalization: Formalization = {
    entity: "社員",
    predicates: articles.map((_, index) => ({ id: `P${index + 1}`, label: `性質${index + 1}` })),
    rules: articles.map(ruleOf),
    assumptions: [],
    limitations: [],
  };
  return { lines: lineMarks(articles), answers: [], formalization };
};

const redoOf = (before: string, after: string): string[] | null => {
  const result = carryOver(savedFor(before), splitArticles(after));
  return result.ok ? result.carried.redo.map((article) => article.label) : null;
};

describe("carryOver: where a sentence ends", () => {
  it("does not end a sentence at a full stop inside brackets", () => {
    const before = "第1条 社員（研修中の者を除く。）\nに支給する。\n第3条 役員には支給しない。";
    assert.deepEqual(redoOf(before, before.replace("社員", "役員")), ["第1条", "2行目"]);
    assert.deepEqual(redoOf(before, before.replace("に支給する。", "に貸与する。")), [
      "第1条",
      "2行目",
    ]);
  });

  it("does not end a sentence at a full stop while a bracket is still open", () => {
    const before = "第1条 社員（研修中の者を除く。\n役員を含む。）\nに支給する。\n第3条 届け出る。";
    assert.deepEqual(redoOf(before, before.replace("に支給する。", "に貸与する。")), [
      "第1条",
      "2行目",
      "3行目",
    ]);
  });

  it("reads everything again when a definition runs past a bracketed full stop", () => {
    const before =
      "第1条 「受給者」とは、社員（研修中の者を除く。）\n及び顧問とする。\n第2条 届け出る。";
    assert.equal(redoOf(before, before.replace("顧問", "役員")), null);
    assert.equal(redoOf(before, before.replace("\n及び顧問とする。", "")), null);
  });

  it("finds a defining word split over the line break", () => {
    const before =
      "第1条 「受給者」と\nは、社員とする。\n第2条 受給者に支給する。\n第3条 届け出る。";
    assert.equal(redoOf(before, before.replace("社員", "役員")), null);
    const plain = "第1条 社員に支給する。\n第2条 受給者に支給する。\n第3条 届け出る。";
    assert.equal(redoOf(plain, before), null);
    assert.equal(redoOf(before, plain), null);
  });
});

const withRule = (text: string, rule: Pick<Rule, "article" | "source">): SavedWork => {
  const work = savedFor(text);
  const formalization = work.formalization ?? assert.fail();
  const rules = [{ ...(formalization.rules[0] ?? assert.fail()), ...rule }];
  return {
    ...work,
    formalization: { ...formalization, rules: [...rules, ...formalization.rules.slice(-1)] },
  };
};

const keptSources = (work: SavedWork, after: string): string[] => {
  const result = carryOver(work, splitArticles(after));
  assert.ok(result.ok, result.ok ? "" : result.reason);
  return result.carried.formalization.rules.map((rule) => rule.source);
};

describe("carryOver: item marks and brackets", () => {
  it("reads a line again when only its item mark changed", () => {
    const before = "第1条 区分\n①の者に支給する。\n第2条 区分②の者に支給しない。\n第3条 届け出る。";
    const after = "第1条 区分\n②の者に支給する。\n第2条 区分②の者に支給しない。";
    assert.deepEqual(redoOf(before, after), ["第1条", "②（2行目）"]);
  });

  it("treats a change to an item mark alone as a changed line, not a reordering", () => {
    const before = "第1条 区分\n①の者に支給する。\n第2条 届け出る。";
    assert.deepEqual(redoOf(before, before.replace("①", "②")), ["第1条", "②（2行目）"]);
  });

  it("reads everything again when an item mark changes inside a definition", () => {
    const before =
      "第1条 「受給者」とは、区分\n①の社員をいう。\n第2条 届け出る。\n第3条 申請する。";
    const after = before.replace("①", "②").replace("申請する。", "報告する。");
    assert.equal(redoOf(before, after), null);
  });

  it("ignores a closing list mark that has nothing open", () => {
    const before = "第1条 1）社員（研修中の者を除く。\n）に支給する。\n第2条 顧問に支給しない。";
    assert.deepEqual(redoOf(before, before.replace("社員", "顧問")), ["第1条", "2行目"]);
    const defining =
      "第1条 1）「受給者」とは、社員（研修中の者を除く。\n役員を含む。）を対象とする。\n第2条 届け出る。";
    assert.equal(redoOf(defining, defining.replace("役員", "顧問")), null);
  });
});

describe("carryOver: renumbered sources", () => {
  it("renumbers each part of a source on its own", () => {
    const before = "第1条 社員\nに支給する。\n第2条 届け出る。";
    const work = withRule(before, { article: "第1条", source: "第1条 社員\n2行目 に支給する。" });
    assert.deepEqual(keptSources(work, `前文。\n${before}`), [
      "第1条 社員\n3行目 に支給する。",
      "第2条 届け出る。",
    ]);
  });

  it("keeps a source part that is a line's exact text", () => {
    const before = "第1条 目的を書く。\n第2条 1. 社員に支給する。\n第3条 申請する。";
    const work = withRule(before, { article: "第2条", source: "1. 社員に支給する。" });
    const after = before.replace("申請する", "届け出る");
    assert.deepEqual(keptSources(work, after), ["1. 社員に支給する。"]);
  });

  it("writes a kept rule's source with its line's current number, so coverage still finds it", () => {
    const before = "前文。\n① 支給する。\n第2条 届け出る。";
    const after = "前文。\n目的を書く。\n① 支給する。\n第2条 届け出る。";
    const result = carryOver(savedFor(before), splitArticles(after));
    assert.ok(result.ok, result.ok ? "" : result.reason);
    assert.deepEqual(
      result.carried.formalization.rules.map((rule) => [rule.article, rule.source]),
      [
        ["1行目", "1行目 前文。"],
        ["①（3行目）", "①（3行目） 支給する。"],
        ["第2条", "第2条 届け出る。"],
      ],
    );
    const missing = unformalizedArticles(splitArticles(after), result.carried.formalization);
    assert.deepEqual(
      missing.map((article) => article.label),
      ["2行目"],
    );
  });

  it("reads a 第N条 again when only its number changed, since an edited number looks the same", () => {
    const before = "第1条 支給する。\n第2条 届け出る。\n第3条 精算する。";
    const after = "第1条 目的を書く。\n第2条 支給する。\n第3条 届け出る。\n第4条 精算する。";
    assert.equal(redoOf(before, after), null);
    const deleted =
      "第4条 違反者には警告する。\n第6条 違反者には支給しない。\n本規約第5条の違反者には支給する。";
    const edited = deleted.replace("第4条 違反者には警告する。\n", "").replace("第6条", "第5条");
    assert.equal(redoOf(deleted, edited), null);
    const defining =
      "第5条 申請する。\n第6条 違反者を「対象者」という。\n対象者には支給する。\n第8条 署名する。";
    const inserted = defining.replace("第6条", "第5条の2 手続は書面とする。\n第7条");
    assert.equal(redoOf(defining, inserted), null);
  });
});

describe("carryOver: numbers and brackets inside a running sentence", () => {
  it("compares a 第N条 that continues a sentence as text", () => {
    const before = [
      "第1条 申請欄の符号が「",
      "第2条」の者には支給する。",
      "第8条 符号「第3条」の者には支給しない。",
      "第9条 署名する。",
      "第10条 届け出る。",
    ].join("\n");
    const after = before.replace("\n第2条」", "\n第3条」").replace("\n第9条 署名する。", "");
    assert.deepEqual(redoOf(before, after), ["第1条", "第3条", "第8条"]);
  });

  it("does not let a list closer close an open quotation", () => {
    const defining =
      "第1条 「対象者」とは、申請欄に「1）申請する。\n2）区分甲」と記入した者とする。\n対象者には支給する。\n第8条 区分乙には支給しない。\n第9条 署名する。";
    const edited = defining.replace("区分甲", "区分乙").replace("\n第9条 署名する。", "");
    assert.equal(redoOf(defining, edited), null);
    const plain =
      "第1条 申請欄に「1）申請する。\n2）区分甲」と記入した者に支給する。\n第8条 区分乙には支給しない。";
    assert.deepEqual(redoOf(plain, plain.replace("区分甲", "区分乙")), ["第1条", "2）（2行目）"]);
  });
});

describe("carryOver: notes that name a line", () => {
  it("follows a line number at the start of a note, and keeps one naming the whole text", () => {
    const before = "前文。\n申請する。\n第2条 署名する。";
    const after = "前文。\n目的を書く。\n申請する。\n第2条 署名する。";
    const work = savedFor(before);
    const formalization = work.formalization ?? assert.fail();
    const limitations = ["2行目（期限）：未処理", "第2条の金額は省略", "全体: 例外なし"];
    const result = carryOver(
      { ...work, formalization: { ...formalization, limitations } },
      splitArticles(after),
    );
    assert.ok(result.ok, result.ok ? "" : result.reason);
    assert.deepEqual(result.carried.formalization.limitations, [
      "3行目（期限）：未処理",
      "第2条の金額は省略",
      "全体: 例外なし",
    ]);
  });
});

describe("carryOver: other quotation marks and inline list marks", () => {
  it("follows “” and ｢｣ like 「」 across lines", () => {
    ["“”", "｢｣"].forEach(([open, close]) => {
      const before = `第1条 申請欄に${open}承認済み。\n第2条${close}と記した者に支給する。\n第4条 署名する。\n第5条 届け出る。`;
      const after = before.replace("第2条", "第3条").replace("\n第4条 署名する。", "");
      assert.deepEqual(redoOf(before, after), ["第1条", "第3条"], open);
    });
  });

  it("reads everything again when a definition inside “” changes", () => {
    const before =
      "第1条 “対象者”とは、“申請する。\n第2条 区分甲”と記した者をいう。\n第3条 対象者に支給する。";
    assert.equal(redoOf(before, before.replace("区分甲", "区分乙")), null);
  });

  it("does not let an inline 1） close an open （", () => {
    const defining =
      "第1条 「対象者」とは、社員（除外対象は 1）休職者。\n2）顧問。）とする。\n第2条 対象者に支給する。\n第3条 署名する。";
    assert.equal(redoOf(defining, defining.replace("顧問", "役員")), null);
    const plain = "第1条 社員（除外対象は 1）休職者。\n2）顧問。）に支給する。\n第2条 署名する。";
    assert.deepEqual(redoOf(plain, plain.replace("顧問", "役員")), ["第1条", "2）（2行目）"]);
  });

  it("still closes （ after a number written inside it", () => {
    const before = "第1条 社員（別表1）に支給する。\n第2条 署名する。";
    assert.deepEqual(redoOf(before, before.replace("社員", "職員")), ["第1条"]);
  });
});

describe("carryOver: notes on a parenthesized item", () => {
  const limitedTo = (text: string, limitations: string[], edited: string): string[] | null => {
    const work = savedFor(text);
    const formalization = work.formalization ?? assert.fail();
    const result = carryOver(
      { ...work, formalization: { ...formalization, limitations } },
      splitArticles(edited),
    );
    return result.ok ? result.carried.formalization.limitations : null;
  };

  ["(1)", "（1）"].forEach((mark) => {
    it(`renumbers a note on ${mark} and drops it when the line goes`, () => {
      const text = `第1条 申請する。\n${mark} 届け出る。\n第2条 精算する。`;
      const notes = [`${mark}（2行目）の期限は未処理`];
      assert.deepEqual(limitedTo(text, notes, `前文。\n${text}`), [
        `${mark}（3行目）の期限は未処理`,
      ]);
      assert.deepEqual(limitedTo(text, notes, text.replace(`\n${mark} 届け出る。`, "")), []);
    });
  });
});

describe("carryOver: a number at the start of a sentence", () => {
  it("reads everything again when a defining sentence's own number changes", () => {
    const before = [
      "第5条に違反した者を「違反者」という。",
      "違反者には支給する。",
      "規約第六条に違反した者には支給しない。",
      "第9条 署名する。",
      "第10条 届け出る。",
    ].join("\n");
    const after = before.replace("第5条に", "第6条に").replace("\n第10条 届け出る。", "");
    assert.equal(redoOf(before, after), null);
  });

  it("reads the line again when its number is part of the sentence", () => {
    const before = "第5条に違反した者には支給しない。\n第9条 署名する。\n第10条 届け出る。";
    const after = before.replace("第5条に", "第6条に").replace("\n第10条 届け出る。", "");
    assert.deepEqual(redoOf(before, after), ["第6条"]);
  });

  it("closes a bracket after a spaced number followed by a particle", () => {
    const before =
      "第1条 旅費（別表 1）を支給する。\n第2条 「社員」とは正社員をいう。\n第3条 署名する。";
    assert.deepEqual(redoOf(before, before.replace("署名する", "押印する")), ["第3条"]);
  });
});

describe("carryOver: a number before a parenthetical or a paragraph", () => {
  const variants = [
    "第5条（第2項を除く。）に違反した会員は退会処分とする。",
    "第5条 第2項に違反した会員は退会処分とする。",
    "第5条  に違反した会員は退会処分とする。",
  ];
  const rest =
    "\n第9条 本規約第六条に違反した会員は退会処分としない。\n第10条 届出は書面で行う。\n第11条 署名する。";

  variants.forEach((first) => {
    it(`reads the line again when its own number changes: ${first}`, () => {
      const before = `${first}${rest}`;
      const after = before.replace("第5条", "第6条").replace("\n第10条 届出は書面で行う。", "");
      assert.deepEqual(redoOf(before, after), ["第6条", "第9条"]);
    });
  });

  it("reads everything again when the number of a defining sentence changes", () => {
    const before = `第5条（第2項を除く。）に違反した会員を「違反者」という。${rest}`;
    const after = before.replace("第5条", "第6条").replace("\n第10条 届出は書面で行う。", "");
    assert.equal(redoOf(before, after), null);
  });
});

describe("carryOver: notes on a line the text no longer has", () => {
  it("drops every note naming a line number the old text did not have, and keeps the rest", () => {
    const before = "第1条 申請する。\n第2条 届け出る。";
    const work = savedFor(before);
    const formalization = work.formalization ?? assert.fail();
    const limitations = [
      "第9条（期限）：未処理",
      "第9条の金額：未処理",
      "第9条：未処理",
      "全体：未処理",
    ];
    const result = carryOver(
      { ...work, formalization: { ...formalization, limitations } },
      splitArticles(before.replace("第2条 届け出る。", "第9条 精算する。")),
    );
    assert.ok(result.ok);
    assert.deepEqual(result.carried.formalization.limitations, ["全体：未処理"]);
  });
});

describe("carryOver: a number edited in place next to a range", () => {
  const rest = "\n第9条 本規約第五条の違反者には支給する。\n第10条 署名する。\n第11条 届け出る。";
  const renumbered = (first: string): string[] | null => {
    const before = `${first}${rest}`;
    return redoOf(before, before.replace("第6条", "第5条").replace("\n第10条 署名する。", ""));
  };

  it("reads the line again when a range starts at its own number", () => {
    assert.deepEqual(renumbered("第6条 から第8条までの違反者には支給しない。"), ["第5条", "第9条"]);
    assert.deepEqual(renumbered("第6条（守秘義務）から第8条までの違反者には支給しない。"), [
      "第5条",
      "第9条",
    ]);
  });

  it("reads a number alone on its line again with the line that runs on from it", () => {
    assert.deepEqual(renumbered("第6条\nに違反した者には支給しない。"), [
      "第5条",
      "2行目",
      "第9条",
    ]);
  });

  it("reads everything again when such a number starts a definition", () => {
    assert.equal(renumbered("第6条 から第8条までに違反した者を「違反者」という。"), null);
  });

  it("keeps an inline list open when the word after 1） only starts with kana", () => {
    const defining =
      "第1条 「対象者」とは、社員（除外対象は 1）やむを得ない事情がある者。\n2）休職者。）とする。\n第2条 対象者には支給する。\n第3条 署名する。";
    assert.equal(redoOf(defining, defining.replace("休職者", "役員")), null);
  });
});

describe("carryOver: an answer whose words name a line", () => {
  const before = "第1条 申請する。\n第2条 届け出る。\n第3条 精算する。\n第4条 署名する。";
  const after = before.replace("届け出る", "報告する");
  const keptWith = (question: string, answer = "はい"): string[][] => {
    const work = {
      ...savedFor(before),
      answers: [{ questionId: "q1", articles: ["第3条"], question, answer }],
    };
    const result = carryOver(work, splitArticles(after));
    assert.ok(result.ok, result.ok ? "" : result.reason);
    return result.carried.answers.map((kept) => kept.articles);
  };

  it("asks again when the question or the answer names a line read again, however it is written", () => {
    [
      "第2条の例外ですか？",
      "第２条の例外ですか？",
      "第二条の例外ですか？",
      "第 2 条の例外ですか？",
    ].forEach((question) => assert.deepEqual(keptWith(question), [], question));
    assert.deepEqual(keptWith("例外ですか？", "第2条の場合を除く"), []);
  });

  it("keeps the answer when the lines it names are kept, or are outside the text", () => {
    assert.deepEqual(keptWith("第1条の例外ですか？", "第四条を除く"), [["第3条"]]);
    assert.deepEqual(keptWith("民法第709条によりますか？"), [["第3条"]]);
  });
});

describe("carryOver: a number edited in place while another line is removed", () => {
  const rest = "\n第9条 本規約第五条の違反者には支給する。\n第10条 署名する。\n第11条 届け出る。";
  const renumbered = (first: string): string[] | null => {
    const before = `${first}${rest}`;
    return redoOf(before, before.replace("第6条", "第5条").replace("\n第10条 署名する。", ""));
  };

  it("reads the line again when its number is edited in place, however the body starts", () => {
    assert.deepEqual(renumbered("第6条（秘密保持）違反の場合は支給しない。"), ["第5条", "第9条"]);
    assert.deepEqual(renumbered("第6条 秘密保持違反の場合は支給しない。"), ["第5条", "第9条"]);
    assert.deepEqual(renumbered("第6条\n秘密保持違反の場合は支給しない。"), [
      "第5条",
      "2行目",
      "第9条",
    ]);
  });

  it("reads everything again when that line defines a word", () => {
    assert.equal(renumbered("第6条（秘密保持）違反の会員を「違反者」という。"), null);
  });

  it("keeps an inline list open after a kanji word that does not name numbered things", () => {
    const defining =
      "第1条 「対象者」とは、社員（除外対象 1）やむを得ない事情がある者。\n2）休職者。）とする。\n第2条 対象者には支給する。\n第3条 署名する。";
    assert.equal(redoOf(defining, defining.replace("休職者", "役員")), null);
    const matter = defining.replace("除外対象", "除外事項");
    assert.equal(redoOf(matter, matter.replace("休職者", "役員")), null);
  });
});

describe("carryOver: an answer naming an item by its line number", () => {
  const before = "前文。\n① 速やかに申請する。\n第9条 署名する。";
  const after = "① 速やかに申請する。\n第9条 署名する。";
  const keptAfter = (question: string, answer: string, edited = after): string[][] => {
    const work = {
      ...savedFor(before),
      answers: [{ questionId: "q1", articles: ["第9条"], question, answer }],
    };
    const result = carryOver(work, splitArticles(edited));
    assert.ok(result.ok, result.ok ? "" : result.reason);
    return result.carried.answers.map((kept) => kept.articles);
  };

  it("asks again when the words name the item's old line, with or without its mark", () => {
    assert.deepEqual(keptAfter("①（2行目）の期限は？", "翌日"), []);
    assert.deepEqual(keptAfter("期限は？", "2行目の翌日"), []);
    assert.deepEqual(keptAfter("期限は？", "２ 行目の翌日"), []);
  });

  it("asks again whenever a line number names a 第N条 line, which cannot be followed", () => {
    const numbered = "前文。\n第6条 届け出る。\n第9条 署名する。";
    const work = {
      ...savedFor(numbered),
      answers: [
        { questionId: "q1", articles: ["第9条"], question: "2行目の期限は？", answer: "翌日" },
      ],
    };
    const moved = carryOver(work, splitArticles(numbered.replace("前文。\n", "")));
    assert.deepEqual(moved.ok ? moved.carried.answers : null, []);
    const still = carryOver(work, splitArticles(numbered.replace("前文", "まえがき")));
    assert.deepEqual(still.ok ? still.carried.answers.length : null, 0);
  });

  it("keeps the answer when the item did not move", () => {
    const edited = before.replace("前文", "まえがき");
    assert.deepEqual(keptAfter("①（2行目）の期限は？", "翌日", edited), [["第9条"]]);
    assert.deepEqual(keptAfter("期限は？", "2行目の翌日", edited), [["第9条"]]);
  });
});

describe("carryOver: an answer kept only while every line its words may name stays", () => {
  const answerOn = (text: string, label: string, said: string) => ({
    ...savedFor(text),
    answers: [{ questionId: "q1", articles: [label], question: "同じですか？", answer: said }],
  });
  const keptAnswers = (work: SavedWork, after: string): number | null => {
    const result = carryOver(work, splitArticles(after));
    return result.ok ? result.carried.answers.length : null;
  };

  it("asks again when a number followed by の names an article that is gone", () => {
    const text = "第1条 申請する。\n第2条 3日以内に届け出る。\n第3条 精算する。\n第4条 報告する。";
    const after = text.replace("\n第2条 3日以内に届け出る。", "");
    assert.equal(keptAnswers(answerOn(text, "第4条", "第2条の3日以内と同じ"), after), 0);
    assert.equal(keptAnswers(answerOn(text, "第4条", "第2条の一部と同じ"), after), 0);
    assert.equal(keptAnswers(answerOn(text, "第4条", "第1条の一部と同じ"), after), 1);
  });

  it("asks again when the sentence the words name is read again through a wrapped line", () => {
    const text =
      "第1条 申請する。\n第2条 申請後、\n3日以内に届け出る。\n第3条 精算する。\n第4条 報告する。";
    const after = text.replace("3日以内", "7日以内");
    assert.equal(keptAnswers(answerOn(text, "第4条", "第2条と同じ"), after), 0);
    assert.equal(keptAnswers(answerOn(text, "第4条", "第3条と同じ"), after), 1);
  });

  it("asks again when a line number names a 第N条 line, even when as many lines were added as removed", () => {
    const text =
      "第1条 申請する。\n第2条 届け出る。\n第3条 精算する。\n第4条 報告する。\n第5条 署名する。";
    const after = text
      .replace("\n第2条", "\n第1条の2 書面による。\n第2条")
      .replace("\n第3条 精算する。", "");
    assert.equal(keptAnswers(answerOn(text, "第4条", "2行目と同じ"), after), 0);
    assert.equal(keptAnswers(answerOn(text, "第4条", "第5条と同じ"), after), 1);
  });
});

describe("carryOver: notes starting with a number followed by の", () => {
  it("keeps a note on an unchanged article whatever follows its number", () => {
    const text = "第1条 申請する。\n第2条 届け出る。\n第3条 精算する。\n第5条の2 署名する。";
    const work = savedFor(text);
    const formalization = work.formalization ?? assert.fail();
    const limitations = [
      "第2条の金額は未処理",
      "第2条の一部は対象外",
      "第2条の3万円の上限は未処理",
      "第5条の2：押印は省略",
    ];
    const after = text.replace("精算する", "清算する").replace("\n第5条の2 署名する。", "");
    const result = carryOver(
      { ...work, formalization: { ...formalization, limitations } },
      splitArticles(after),
    );
    assert.ok(result.ok, result.ok ? "" : result.reason);
    assert.deepEqual(result.carried.formalization.limitations, limitations.slice(0, 3));
  });
});

describe("carryOver: an answer naming an article that spans several lines", () => {
  const text =
    "第1条 書面を用いる。\n第2条 申請には承認を要する。\n２ 申請は部長が承認する。\n第3条 変更にも承認を要する。\n第4条 署名する。";
  const keptWith = (said: string, after: string): number | null => {
    const work = {
      ...savedFor(text),
      answers: [{ questionId: "q1", articles: ["第3条"], question: "承認者は？", answer: said }],
    };
    const result = carryOver(work, splitArticles(after));
    return result.ok ? result.carried.answers.length : null;
  };

  it("asks again when a paragraph of the named article is edited, added or removed", () => {
    const edited = text.replace("部長", "課長");
    const added = text.replace("\n第3条", "\n３ 急ぐときは課長が承認する。\n第3条");
    const removed = text.replace("\n２ 申請は部長が承認する。", "");
    [edited, added, removed].forEach((after) =>
      assert.equal(keptWith("第2条と同じ", after), 0, after),
    );
  });

  it("keeps the answer while the named article, paragraphs included, is whole", () => {
    const elsewhere = text.replace("書面を用いる", "電子でもよい");
    assert.equal(keptWith("第2条と同じ", elsewhere), 1);
    assert.equal(keptWith("第2条第2項と同じ", elsewhere), 1);
    assert.equal(keptWith("第2条第2項と同じ", text.replace("部長", "課長")), 0);
    assert.equal(keptWith("前条と同じ", elsewhere), 0);
    assert.equal(keptWith("条件は同じ", elsewhere), 1);
  });
});
