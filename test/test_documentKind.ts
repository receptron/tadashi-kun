import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import {
  type DocumentKind,
  ambiguityFocus,
  DOCUMENT_KIND_NAMES,
  DOCUMENT_KINDS,
  guessDocumentKind,
} from "../src/core/documentKind.js";

const kindOf = (text: string): string => guessDocumentKind(splitArticles(text));

describe("guessDocumentKind", () => {
  it("tells each kind of document apart by its words", () => {
    assert.equal(kindOf("第1条 社員は出張を申請する。\n第2条 上長は承認する。"), "regulation");
    assert.equal(kindOf("第1条 甲は乙に業務を委託する。\n第2条 乙は甲に報告する。"), "contract");
    assert.equal(kindOf("1. まず電源を入れる。\n2. 次に画面を確認する。"), "procedure");
    assert.equal(kindOf("システムは入力値を検査する。\n画面に結果を出す。"), "specification");
    assert.equal(kindOf("社員各位\n健康診断のお知らせ\n期限までに受けてください。"), "notice");
  });

  it("does not take 甲 or 乙 inside another word for a contract party", () => {
    assert.equal(kindOf("甲府支店で申請する。\n乙女座の社員。"), "other");
    assert.equal(kindOf("大乙に頼む。\n大乙の担当。"), "other");
  });

  it("calls a text with fewer than two clues another kind of document", () => {
    assert.equal(kindOf(""), "other");
    assert.equal(kindOf("今日は晴れ。"), "other");
    assert.equal(kindOf("第1条 晴れ。"), "other");
    assert.equal(kindOf("第１条 A。\n第二条 B。"), "regulation");
  });

  it("prefers the kind with more clues, and the earlier kind on a tie", () => {
    assert.equal(kindOf("第1条 甲は払う。\n第2条 乙は受け取る。\n第3条 社員は休む。"), "contract");
    assert.equal(kindOf("契約の手順\n契約書を作る。\n手順を守る。"), "contract");
    assert.equal(kindOf("手順\nまず確認する。\n次に作業する。\n第1条 社員は守る。"), "procedure");
    assert.equal(kindOf("仕様\nシステムは止まる。\n手順を守る。\n作業する。"), "specification");
    assert.equal(kindOf("第1条 甲は社員の規程を送る。"), "contract");
    assert.equal(kindOf("各位\nお知らせ\n仕様\n画面"), "notice");
    assert.equal(kindOf("第1条 社員は規程と規則を守る。甲"), "regulation");
  });
});

describe("document kind names, focus and contract words", () => {
  it("names every kind and says what to look at for it", () => {
    DOCUMENT_KINDS.forEach((kind) => {
      assert.ok(DOCUMENT_KIND_NAMES[kind].length > 0);
      assert.ok(ambiguityFocus(kind).length > 0);
    });
    const expected: [DocumentKind, RegExp][] = [
      ["regulation", /例外がどこまで及ぶか/],
      ["contract", /どちらの当事者の義務か/],
      ["procedure", /手順の順番/],
      ["specification", /数値の範囲/],
      ["notice", /対象になる人/],
      ["other", /^誰が・いつ・どの場合に・何をするか$/],
    ];
    expected.forEach(([kind, focus]) => assert.match(ambiguityFocus(kind), focus, kind));
    assert.deepEqual(DOCUMENT_KIND_NAMES, {
      regulation: "規程",
      contract: "契約書",
      procedure: "手順書",
      specification: "仕様書",
      notice: "お知らせ",
      other: "その他の文章",
    });
  });

  it("reads every clue word, twice, as its kind", () => {
    const clues: [string, string[]][] = [
      ["notice", ["お知らせ", "各位", "ご案内", "ご注意", "ください"]],
      ["specification", ["仕様", "要件", "機能", "画面", "入力値", "システム"]],
      ["procedure", ["手順", "作業", "まず", "次に", "操作", "確認する"]],
      ["regulation", ["規程", "規則", "規定", "社員", "従業員"]],
    ];
    clues.forEach(([kind, words]) =>
      words.forEach((word) => assert.equal(kindOf(`${word}\n${word}`), kind, word)),
    );
  });

  it("breaks a tie between procedure and regulation toward procedure, and reads 丙 alone", () => {
    assert.equal(kindOf("手順\n作業\n社員\n規程"), "procedure");
    assert.equal(kindOf("丙は払う。"), "contract");
    assert.equal(kindOf("甲は各位にお知らせください。"), "contract");
  });

  it("reads each contract word alone as a contract", () => {
    ["委託者", "受託者", "当事者", "契約"].forEach((word) => {
      assert.equal(kindOf(`${word}は書類を送る。`), "contract", word);
    });
  });
});
