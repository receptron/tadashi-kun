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

const TERMS_OF_USE = [
  "本サービス利用規約",
  "第1条 この規約は、当社が提供する本サービスの利用条件を定める。",
  "第2条 会員は、登録した情報をできる限り正確に保つ。",
  "第3条 当社は、会員の同意なく本サービスの内容を変更できるものとする。",
  "第4条 会員は、第三者に本サービスを利用させてはならない。",
  "第5条 当社は、会員が前条に違反したときは、利用を停止することがある。",
  "第6条 この規約の解釈は、日本法による。",
  "第7条 会員は、退会を申し出ることができる。",
  "第8条 当社は、事前に通知して本サービスを終了できる。",
].join("\n");

const WORK_RULES = [
  "就業規則",
  "第1条 この規則は、社員の就業に関する事項を定める。",
  "第2条 社員は、会社の指示に従う。",
  "第3条 社員は、遅刻するときは上長に届け出る。",
  "第4条 会社は、社員の健康に配慮する。",
  "第5条 従業員は、規程を守る。",
].join("\n");

const numbered = (title: string, lines: string[]): string =>
  [title, ...lines.map((line, index) => `第${index + 1}条 ${line}`)].join("\n");

const NEUTRAL_ARTICLES = [
  "利用者は登録する。",
  "利用者は料金を支払う。",
  "転売を禁ずる。",
  "退会は自由とする。",
];

const NOT_TITLES: [string, string][] = [
  [
    "画面名：利用規約\n機能概要：本サービスの利用規約を表示する。\n同意ボタンを押すと登録画面に遷移する。",
    "specification",
  ],
  [
    "対象文書：本サービス利用規約\n会員各位\n改定のお知らせです。変更点をご確認ください。",
    "notice",
  ],
  [
    "第２章　労働契約\n第５条 会社は、社員の採用時に労働条件を明示する。\n第６条 新たに採用した社員の試用期間は三か月とする。",
    "regulation",
  ],
  [
    "第二章 労働契約\n第五条 会社は、社員の採用時に労働条件を明示する。\n第六条 社員の試用期間は三か月とする。",
    "regulation",
  ],
  ["1、利用規約\nまず利用規約を確認する。\n2、会員登録\n次に氏名を入力する。", "procedure"],
  [
    "画面名\t利用規約\n機能概要\t本サービスの利用規約を表示する。\n同意ボタンを押すと登録画面に遷移する。",
    "specification",
  ],
  ["・利用規約\nまず利用規約を確認する。\n次に同意ボタンを押す。", "procedure"],
  ["本サービス利用規約\n改定のお知らせ\n会員各位\n変更点をご確認ください。", "notice"],
  [numbered("画面名\t利用規約", NEUTRAL_ARTICLES), "regulation"],
  [numbered("・利用規約", NEUTRAL_ARTICLES), "regulation"],
  [
    "本サービス利用規約\n第5条の改定のお知らせ\n会員各位\n来月から退会の申請期限を変更します。詳細はマイページをご確認ください。",
    "notice",
  ],
  ["会員各位\n運送約款改定のお知らせ\n4月から適用します。", "notice"],
  [
    "業務委託契約書\n第5条の改定のお知らせ\n受託先各位\n来月から報告期限を変更します。詳細は添付資料をご確認ください。\n提出先の変更にもご注意ください。",
    "notice",
  ],
  ["1. 利用規約\n2. まず内容を読む。\n3. 次に同意する。", "procedure"],
  [
    "本サービス利用規約\n改定のお知らせ\nご利用者各位\n現在の契約にも来月から新料金が適用されます。\n詳細をご確認ください。解約期限にご注意ください。",
    "notice",
  ],
];

describe("an agreement title", () => {
  it("makes a numbered document a contract, however many articles follow", () => {
    assert.equal(kindOf(numbered("利用規約", NEUTRAL_ARTICLES)), "contract");
    assert.equal(kindOf(numbered("運送約款", NEUTRAL_ARTICLES)), "contract");
    assert.equal(kindOf(numbered("業務委託契約書", NEUTRAL_ARTICLES)), "contract");
    assert.equal(kindOf(numbered("業務委託契約", NEUTRAL_ARTICLES)), "contract");
  });

  it("counts for an agreement written without article numbers too", () => {
    const booking = [
      "予約・決済サービス利用規約",
      "予約は決済画面で支払を完了した時点で成立します。",
      "システムの保守中は予約できません。",
    ].join("\n");
    assert.equal(kindOf(booking), "contract");
  });

  it("counts only as a title, not as a sentence or a word inside an article", () => {
    assert.equal(
      kindOf(numbered("登録前に確認すること。利用規約", NEUTRAL_ARTICLES)),
      "regulation",
    );
    assert.equal(kindOf(numbered("本サービス　利用規約", NEUTRAL_ARTICLES)), "contract");
    assert.equal(kindOf(numbered("本サービス 利用規約", NEUTRAL_ARTICLES)), "contract");
    assert.equal(kindOf(numbered("就業規則", NEUTRAL_ARTICLES)), "regulation");
    assert.equal(kindOf(numbered("第1条 利用規約", NEUTRAL_ARTICLES)), "regulation");
    const steps = "1. 利用規約\n2. まず画面を開く。\n3. 次に内容を確認する。\n4. 送信操作を行う。";
    assert.equal(kindOf(steps), "procedure");
  });

  it("does not take a labelled field, a numbered heading or a list item for a title", () => {
    NOT_TITLES.forEach(([text, kind]) => assert.equal(kindOf(text), kind, text));
  });
});

describe("words a contract shares with other documents", () => {
  it("does not turn work rules, association rules, steps, specifications or notices into a contract", () => {
    const cases: [string, string][] = [
      [
        "就業規則\n第1条 当社の勤務時間は午前九時から午後五時までとする。\n第2条 休日は当社が定める。",
        "regulation",
      ],
      [
        "会員規程\n第1条 本会の会員は総会で議決権を有する。\n第2条 正会員は理事に立候補できる。",
        "regulation",
      ],
      ["登録手順\n1. まず本サービスにログインする。\n2. 次に氏名を登録する。", "procedure"],
      ["システム仕様書\n本サービスは入力値を検証する。", "specification"],
      ["会員各位\n休館のお知らせ\n詳細をご覧ください。", "notice"],
    ];
    cases.forEach(([text, kind]) => assert.equal(kindOf(text), kind, text));
  });

  it("does not let one mention of the terms of use outweigh other clues", () => {
    const cases: [string, string][] = [
      ["会員各位\n利用規約改定のお知らせ\n詳細をご覧ください。", "notice"],
      ["システム仕様書\n本サービスは利用規約の同意画面を表示する。", "specification"],
      ["登録手順\nまず利用規約を確認する。", "procedure"],
      ["会員規程\n第1条 会員は本会の規約を守る。\n第2条 会費は年払いとする。", "regulation"],
      ["会員各位\n利用規約改定のお知らせ\n4月から適用します。", "notice"],
      ["登録手順\nまず利用規約に同意する。", "procedure"],
      ["システム仕様書\n利用規約への同意を必須とする。", "specification"],
      ["会員規程\n第1条 会員は本会の規約を守る。", "regulation"],
      ["会員各位\n利用規約改定のお知らせ\n新しい利用規約をご覧ください。", "notice"],
    ];
    cases.forEach(([text, kind]) => assert.equal(kindOf(text), kind, text));
  });

  it("leaves bylaws titled 規約 to the other clues", () => {
    const bylaws = numbered("マンション管理規約", [
      "この規約は管理組合の運営について定める。",
      "組合員は総会で議決権を有する。",
      "理事は総会で選任する。",
    ]);
    assert.equal(kindOf(bylaws), "regulation");
    assert.equal(kindOf(numbered("自治会規約", NEUTRAL_ARTICLES)), "regulation");
  });
});

describe("terms of use and work rules", () => {
  it("calls terms of use a contract, though they are numbered by articles", () => {
    assert.equal(kindOf(TERMS_OF_USE), "contract");
  });

  it("keeps work rules a regulation", () => {
    assert.equal(kindOf(WORK_RULES), "regulation");
  });

  it("calls an agreement by its own name a contract", () => {
    assert.equal(kindOf("運送約款\n第1条 荷物を運ぶ。\n第2条 料金を受け取る。"), "contract");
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
