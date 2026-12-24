import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { carryOver } from "../src/core/carryOver.js";
import { savedFor } from "./savedWork.js";

// How many saved answers survive an edit, with one answer on the line labelled `on`.
const keptAfter = (
  before: string,
  after: string,
  on: string,
  said: string,
  asked = "承認者は？",
) => {
  const work = {
    ...savedFor(before),
    answers: [{ questionId: "q1", articles: [on], question: asked, answer: said }],
  };
  const result = carryOver(work, splitArticles(after));
  return result.ok ? result.carried.answers.length : null;
};

// Asked again: the answer was dropped, or everything is being checked again from the start.
const asksAgain = (kept: number | null): boolean => kept === 0 || kept === null;

describe("carryOver: an answer naming an article that spans several lines", () => {
  const text =
    "第1条 書面を用いる。\n第2条 申請には承認を要する。\n２ 申請は部長が承認する。\n第3条 変更にも承認を要する。\n第4条 署名する。";
  const keptWith = (said: string, after: string) => keptAfter(text, after, "第3条", said);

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

describe("carryOver: an article whose end is a wrapped line", () => {
  const text =
    "第1条 申請は書面で行う。\n第2条 更新の手続は、\n第1条に準ずる。\n２ 更新は部長の承認を要する。\n第3条 変更にも承認を要する。\n第4条 署名する。";

  it("asks again when the wrapped article's paragraph changes", () => {
    const after = text.replace("部長", "課長");
    assert.ok(asksAgain(keptAfter(text, after, "第3条", "第2条第2項と同じ")));
  });

  it("asks again when the wrapped line names a paragraph or the line before ends in 、", () => {
    const withParagraph = text
      .replace("第1条 申請は書面で行う。", "第1条 申請は書面で行う。\n２ 代理を認める。")
      .replace("更新の手続は、", "更新の手続については")
      .replace("第1条に準ずる。", "第1条第2項に準ずる。");
    const plain = text.replace("第1条に準ずる。", "第1条 申請者が定める。");
    const spaced = [" ", "\u3000"].map((space) =>
      withParagraph.replace("第1条第2項に準ずる。", `第1条第2項${space}に準ずる。`),
    );
    [withParagraph, plain, ...spaced].forEach((before) =>
      assert.ok(
        asksAgain(keptAfter(before, before.replace("部長", "課長"), "第3条", "第2条第2項と同じ")),
        before,
      ),
    );
  });

  it("still trusts an article that ends before a real heading", () => {
    const plain =
      "第1条 書面で行う。\n（承認）\n第2条 部長が承認する\n（変更）\n第3条 変更にも承認を要する。";
    const after = plain.replace("書面", "電子");
    assert.equal(keptAfter(plain, after, "第3条", "第2条と同じ"), 1);
  });
});

describe("carryOver: quotations in an answer", () => {
  const text =
    "第1条 書面で行う。\n第2条 新規申請には部長の承認を要する。\n第3条 更新申請にも承認を要する。\n第4条 課長は更新申請を承認してはならない。";
  const edited = text.replace("部長", "課長");

  it("reads a person's quoted words like the rest of the answer", () => {
    assert.equal(keptAfter(text, edited, "第3条", "「前条と同じ」としてください。"), 0);
  });

  it("skips a quotation of the answer's own line, asides and spaces left out", () => {
    const own =
      "第1条 書面を用いる。\n第2条 前条（電子を含む）の 書面で行う。\n第3条 署名する。\n第4条 保存する。";
    const after = own.replace("保存", "廃棄");
    assert.equal(keptAfter(own, after, "第2条", "はい", "「前条の書面で行う」とは？"), 1);
    assert.equal(keptAfter(own, after, "第2条", "はい", "「前条と同じ書面」とは？"), 0);
    assert.equal(keptAfter(own, after, "第2条", "はい", "「前条（電子を含む）の書面」とは？"), 1);
  });

  it("skips a quotation that is an exact part of the line, its aside included", () => {
    const own =
      "第1条 書面を用いる。\n第2条 申請を受け付ける。\n第3条 更新には承認（前条の場合を除く。）を要する。\n第4条 保存する。";
    const after = own.replace("\n第4条 保存する。", "");
    ["「前条の場合を除く。」の範囲は？", "「（前条の場合を除く。）」の範囲は？"].forEach((asked) =>
      assert.equal(keptAfter(own, after, "第3条", "はい", asked), 1, asked),
    );
  });

  it("reads an aside the person added to a quotation as their words", () => {
    const rule =
      "第1条 書面を用いる。\n第2条 新規申請は部長が承認する。\n第3条 更新には承認を要する。\n第4条 課長は更新を承認してはならない。";
    const after = rule.replace("部長", "課長");
    ["「承認（第2条と同じ）」としてください", "「承認(第2条と同じ)」としてください"].forEach(
      (said) => assert.equal(keptAfter(rule, after, "第3条", said), 0, said),
    );
  });
});

describe("carryOver: references in an answer that cannot be followed to one line", () => {
  const text =
    "第1条 書面で行う。\n第2条 申請を受け付ける。\n第3条 部長が承認する。\n第4条 手続を定める。";
  const edited = text.replace("受け付ける", "審査する");

  it("asks again for a range and for a paragraph named in another sentence", () => {
    [
      "第1条第2項から第3条までと同じ",
      "第1条の2から第3条までと同じ",
      "第1条は書式だけです。承認者は第2項に合わせます。",
    ].forEach((said) => assert.equal(keptAfter(text, edited, "第4条", said), 0, said));
  });

  it("keeps words that only look like a relative reference", () => {
    const deleted = text.replace("\n第4条 手続を定める。", "");
    [
      "契約社員も正社員と同条件ですか？",
      "同一条件ですか？",
      "各項目の記入は必須ですか？",
      "一項目でも未記入なら不可ですか？",
      "全3項目が必須ですか？",
      "本条例に従います。",
      "第2条の2項の期限は？",
    ].forEach((asked) => assert.equal(keptAfter(text, deleted, "第2条", "はい", asked), 1, asked));
    ["同条の期限は？", "各項の記入は必須ですか？"].forEach((asked) =>
      assert.equal(keptAfter(text, deleted, "第2条", "はい", asked), 0, asked),
    );
  });

  it("keeps a numbered day or class that names no line", () => {
    const elsewhere = text.replace("書面", "電子");
    ["翌月の第1営業日までです。", "第2種会員だけです。"].forEach((said) =>
      assert.equal(keptAfter(text, elsewhere, "第3条", said), 1, said),
    );
  });
});
