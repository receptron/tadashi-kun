import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { splitArticles, type Article } from "../src/core/articles.js";
import { definedTermCandidates } from "../src/core/definedTermCandidates.js";
import { detectCandidates, type Tokenize } from "../src/core/detect.js";
import { candidatesToQuestions } from "../src/core/questions.js";
import { createTokenizer } from "../src/node/tokenizer.js";

const LONG_TEXT_LENGTH = 200_000;
const LONG_TEXT_REPEATS = 5_000;
const LONG_TEXT_BUDGET_MS = 2_000;
const MANY_TERMS = 5_000;

const article = (text: string): Article => ({ label: "第1条", text });

const terms = (text: string): string[] =>
  definedTermCandidates(article(text)).map(
    ({ question }) => /^「([^」]+)」/.exec(question)?.[1] ?? "",
  );

const excerpts = (text: string): string[] =>
  definedTermCandidates(article(text)).map(({ excerpt }) => excerpt);

describe("defined term candidates: aliases", () => {
  it("finds an alias in a parenthesis that opens with 以下, with or without a scope", () => {
    [
      ["退職又は休職（以下この号及び次項において「退職等」という。）", "退職等"],
      ["この会社（以下、この規程において「会社」という。）", "会社"],
      ["出張（以下この章において、「対象出張」という。）", "対象出張"],
      ["退職（以下この条において単に「退職」という。）", "退職"],
      ["（以下この規程の第3章において「対象」という。）", "対象"],
      ["株式会社甲（以下「甲」という。）", "甲"],
    ].forEach(([text, term]) => assert.deepEqual(terms(text), [term], text));
    assert.deepEqual(excerpts("株式会社甲（以下「甲」という。）"), ["「甲」という"]);
  });

  it("takes an alias only after （以下 with nothing else before the term", () => {
    [
      "これを「申請」という人もいる。",
      "以下のとおり（「申請」という。）",
      "金額が一万円以下の場合、「少額」という表示を付す。",
      "（金額は一万円以下）「少額」という表示を付す。",
      "金額が一万円以下の場合において「少額」という表示を付す。",
      "金額が一万円以下、「少額」という表示を付す。",
      "（以下に該当する場合、「対象」という表示を付す。）",
      "（以下に掲げる場合において「対象」という表示を付す。）",
      "（以下の例では、便宜上「対象」という。）",
    ].forEach((text) => assert.deepEqual(terms(text), [], text));
  });
});

describe("defined term candidates: definitions", () => {
  it("asks without naming a scope, so no scope is widened", () => {
    assert.deepEqual(
      definedTermCandidates(article("この章において「出張」とは、勤務地を離れることをいう。")).map(
        ({ question, options }) => [question, options],
      ),
      [
        [
          "「出張」は、決めた文に書いてある範囲では、ここで決めた意味で使いますか？",
          [
            "この文が言葉の意味を決めているなら、書いてある範囲でその意味で使う",
            "いいえ、指すものか使う範囲が違う（どう違うかを書き足す）",
            "この文は言葉の意味を決める文ではない",
          ],
        ],
      ],
    );
  });

  it("does not affirm a definition by default for a sentence that describes an act", () => {
    const [candidate] = definedTermCandidates(article("「お客様」とは、別れ際に必ずお礼をいう。"));
    assert.equal(
      candidate.options[0],
      "この文が言葉の意味を決めているなら、書いてある範囲でその意味で使う",
    );
    assert.equal(candidate.options.at(-1), "この文は言葉の意味を決める文ではない");
  });

  it("reads past a parenthesis that holds its own sentence or its own をいう", () => {
    assert.deepEqual(
      excerpts(
        "「職員」とは、社員（役員を除く。）をいう。「対象者」とは、社員（正社員をいう。）及び役員をいう。",
      ),
      [
        "「職員」とは、社員（役員を除く。）をいう",
        "「対象者」とは、社員（正社員をいう。）及び役員をいう",
      ],
    );
  });

  it("closes an unfinished とは、 at the end of its sentence", () => {
    assert.deepEqual(
      excerpts("「申請」とは、何を指すか。この規程において「届出」とは、書面をいう。"),
      ["「届出」とは、書面をいう"],
    );
  });

  it("does not read two definitions chained in one sentence", () => {
    assert.deepEqual(
      terms("「本店」とは、東京の事務所をいい、「支店」とは、大阪の事務所をいう。"),
      [],
    );
  });
});

describe("defined term candidates: two とは in one clause", () => {
  it("asks about neither when an ending may close either one", () => {
    [
      "「第三者」とは、契約当事者である「甲」及び「乙」とは、一切の利害関係を有しない者をいう。",
      "第三者とは、契約当事者である「甲」及び「乙」とは、一切の利害関係を有しない者をいう。",
      "「甲」とは、直接取引を行わないものとし、本条において「直接取引」とは、仲介者を介さない取引をいう。",
      "「職員」とは、役員をいう",
      "第三者とは、本契約に基づき商品の販売又は役務の提供に関する取引を継続して行う契約当事者である「甲」及び「乙」とは、一切の利害関係を有しない者をいう。",
      "第三者とは、契約当事者（法人を含む。）である「甲」及び「乙」とは、一切の利害関係を有しない者をいう。",
      "「甲」とは、直接取引を行わないものとし、本条において直接取引とは、仲介者を介さない取引をいう。",
      "本条は第三者（第三者とは、契約当事者である「甲」及び「乙」とは、一切の利害関係を有しない者をいう。）に適用する。",
      "第三者とは契約当事者である「甲」及び「乙」とは、一切の利害関係を有しない者をいう。",
      "「甲」とは、直接取引を行わないものとし、本条において直接取引とは仲介者を介さない取引をいう。",
      "「第三者」とは、契約当事者（本契約を締結した者をいう。）である「甲」及び「乙」とは、一切の利害関係を有しない者をいう。",
    ].forEach((text) => assert.deepEqual(terms(text), [], text));
    assert.deepEqual(
      terms(
        "本条は第三者（第三者とは、「甲」及び「乙」とは、無関係の者をいう。）に適用する。「丙」とは、仲介者をいう。",
      ),
      ["丙"],
    );
  });
});

describe("defined term candidates: a definition opens its clause", () => {
  it("does not take a term in the middle of a clause, or a rejected reading", () => {
    [
      "第三者とは、契約当事者（本契約を締結した者をいう。）である「甲」及び「乙」とは、一切の利害関係を有しない者をいう。",
      "「甲」及び「乙」とは、それぞれ売主及び買主をいう。",
      "第三者（「甲」及び「乙」とは、一切の利害関係を有しない者をいう。）に通知する。",
      "「職員」とは、役員をいう、という解釈は採らない。",
      "「職員」とは、役員をいう，という解釈は採らない。",
      "「職員」とは、役員をいい、正社員を含むという解釈は採らない。",
      "「職員」とは、役員をいい、「正社員」を含むという解釈は採らない。",
      "「職員」とは、役員をいい、「社員」とは、正社員をいう、という解釈は採らない。",
      "「職員」とは、役員をいい、正社員を含むという解釈は採らず、本条において「社員」とは、正社員をいう。",
      "「甲」とは、直接取引を行わないものとし、本条において「直接取引」は、仲介者を介さない取引をいう。",
      "「甲」とは、直接取引を行わないものとし、本条において直接取引は、仲介者を介さない取引をいう。",
      "「本店」とは、東京の事務所をいい、「支店」の所在地は別に定める。",
      "画面に〈用語の説明。「管理者」とは、責任者をいう。〉と表示する。",
      "画面に〈当社（以下「甲」という。）〉と表示する。",
      ...["、", "，", ",", "､"].map(
        (comma) =>
          `「甲」とは、直接取引を行わないものとし${comma}本条で「直接取引」という場合${comma}仲介者を介さない取引をいう。`,
      ),
      "「甲」とは、直接取引を行わないものとし、本条において直接取引（海外取引を除く。）は、仲介者を介さない取引をいう。",
      "「甲」とは、直接取引を行わないものとし、本条において「直接取引」 は、仲介者を介さない取引をいう。",
      "「甲」とは、直接取引を行わないものとし、本条において“直接取引”は、仲介者を介さない取引をいう。",
      "「甲」とは、取引を行わないものとし、取引の相手方では、仲介者を介さない取引をいう。",
      "「甲」とは、直接取引を行わないものとし、本条において直接取引（海外取引を除く。）は仲介者を介さない取引をいう。",
      "「甲」とは、直接取引を行わないものとし、本条において「直接取引」 は仲介者を介さない取引をいう。",
      "「甲」とは、直接取引を行わないものとし、本条において“直接取引”は仲介者を介さない取引をいう。",
      "「甲」とは、APIを共有しないものとし、本条においてAPIはアプリケーション・プログラミング・インターフェースをいう。",
      '「甲」とは、直接取引を行わないものとし、本条において"直接取引"は仲介者を介さない取引をいう。',
      "「甲」とは、直接取引を行わないものとし、本条で「直接取引」というときは仲介者を介さない取引をいう。",
      "「職員」とは社員をいう。",
      "画面に【用語の説明。「管理者」とは、責任者をいう。】と表示する。",
      "画面に【当社（以下「甲」という。）】と表示する。",
      "画面に［用語の説明。「管理者」とは、責任者をいう。］と表示する。",
      "画面に〔当社（以下「甲」という。）〕と表示する。",
      "「甲」とは、直接取引を行わないものとし、本条で「直接取引」という場合、仲介者を介さない取引をいう。",
      "画面に[用語の説明。「管理者」とは、責任者をいう。]と表示する。",
      "画面に[当社（以下「甲」という。）]と表示する。",
      "「甲」とは、誰を指すか？　誤答例：買主をいう。",
      "「甲」とは、誰を指すか?誤答例買主をいう。",
      "「甲」とは、誰を指すかの問い　誤答例として買主をいう。",
      "株式会社山田（以下「　」という。）",
      "「　」とは、正社員をいう。",
      "「 」とは、正社員をいう。",
      "「甲」とは、直接取引を行わないものとし本条においてAPIはアプリケーション・プログラミング・インターフェースをいう。",
      "画面に{用語の説明。「管理者」とは、責任者をいう。}と表示する。",
      "画面に｛当社（以下「甲」という。）｝と表示する。",
      "画面に＂用語の説明。「管理者」とは、責任者をいう。＂と表示する。",
      "画面に《「管理者」とは、責任者をいう。》と表示する。",
      "画面に《当社（以下「甲」という。）》と表示する。",
    ].forEach((text) => assert.deepEqual(terms(text), [], text));
  });
});

describe("defined term candidates: what a body may hold", () => {
  it("does not take a body with a symbol, no words, or a quotation closed by another mark", () => {
    [
      "「甲」とは、誰を指すか★誤答例買主をいう。",
      "「甲」とは、直接取引を行わないものとし本条で「直接取引」という場合仲介者を介さない取引をいう。",
      "「甲」とは、直接取引を行わないものとし本条で「直接取引」といい仲介者を介さない取引をいう。",
      "「管理者」とは、責任者をいう。’と表示する。",
      "画面に‘用語の説明。「管理者」とは、責任者をいう。’と表示する。",
      "画面に‘当社（以下「甲」という。）’と表示する。",
      "画面に〖用語の説明。「管理者」とは、責任者をいう。〗と表示する。",
      "画面に«当社（以下「甲」という。）»と表示する。",
      "株式会社山田（以下「\u200B」という。）",
      "「\u200B」とは、正社員をいう。",
      "「・」とは、正社員をいう。",
      "「対象者」とは、社員（職員とは別に定める者）をいう。",
      "「甲」とは、誰を指すか🆖買主をいう。",
      "「職員」とは、をいう。",
      "「職員」とは、（　）をいう。",
      "「職員」とは、「」をいう。",
      '画面に＂半角の引用符"を入力する。当社（以下「甲」という。）＂と表示する。',
      '画面に"全角の引用符＂を入力する。当社（以下「甲」という。）"と表示する。',
    ].forEach((text) => assert.deepEqual(terms(text), [], text));
  });
});

describe("defined term candidates: where a definition may open", () => {
  it("takes a definition after a sentence, a scope phrase, or a quotation that closed", () => {
    assert.deepEqual(
      terms(
        "画面に《「管理者」とは、責任者をいう。》と表示する。この規程において「職員」とは、社員をいう。",
      ),
      ["職員"],
    );
    assert.deepEqual(terms("本条において、「職員」とは、社員をいう。"), ["職員"]);
    assert.deepEqual(terms("「職員」とは、正社員又は契約社員をいう。"), ["職員"]);
    assert.deepEqual(terms("「職員」とは、社員（役員、顧問を除く。）をいう。"), ["職員"]);
    assert.deepEqual(terms("画面に[用語の説明]と表示する。「職員」とは、社員をいう。"), ["職員"]);
    assert.deepEqual(terms("画面に{用語の説明}と表示する。「職員」とは、社員をいう。"), ["職員"]);
    assert.deepEqual(terms('画面に＂引用符"＂と表示する。「職員」とは、社員をいう。'), ["職員"]);
    assert.deepEqual(terms("「職員」とは、正社員・契約社員をいう。"), ["職員"]);
    assert.deepEqual(terms("「職員」とは，正社員をいう。"), ["職員"]);
    assert.deepEqual(terms("画面に‘説明’と表示する。「職員」とは、社員をいう。"), ["職員"]);
    assert.deepEqual(
      terms("「管理者」とは、責任者をいう。’と表示する。「職員」とは、社員をいう。"),
      ["職員"],
    );
    assert.deepEqual(terms("画面に【用語の説明】と表示する。「職員」とは、社員をいう。"), ["職員"]);
  });
});

describe("defined term candidates: what is not a definition", () => {
  it("does not take a comparison, a quotation, or とは without an ending in the sentence", () => {
    [
      "「対象者」とは、「職員」とは異なる者をいう。",
      "「対象者」とは、「職員」とは別に、委託業務に従事する者をいう。",
      "「甲」とは、越境取引を行わないものとし、本条において越境取引とは異なる国に所在する当事者間の取引をいう。",
      "「甲」とは、越境取引を行わないものとし、本条において越境取引とは別に定める基準に該当する取引をいう。",
    ].forEach((text) => assert.deepEqual(terms(text), [], text));
    assert.deepEqual(
      excerpts(
        "「対象者」とは、「職員」とは異なり、委託業務に従事する者をいう。この章において「職員」とは、正社員をいう。",
      ),
      ["「職員」とは、正社員をいう"],
    );
    assert.deepEqual(terms("「職員」とは、役員をいうものではない。"), []);
    assert.deepEqual(terms(`「甲」とは、${"あ".repeat(291)}をいうものではない。`), []);
    assert.deepEqual(
      terms(
        "「申請」とは、『「届出」とは、書面による通知をいう。』にいう「届出」と同じ意味ではない。",
      ),
      [],
    );
    assert.deepEqual(
      excerpts("「申請」とは、『「届出」とは、書面による通知をいう。』と書いた書面をいう。"),
      ["「申請」とは、『「届出」とは、書面による通知をいう。』と書いた書面をいう"],
    );
    assert.deepEqual(terms("「職員」とは、社員をいいかえた言葉である。"), []);
    [
      "「申請」とは何か。次の条で定めるものをいう。",
      "「申請」とは、何を指すか。次の条で定めるものをいう。",
      "当社（「甲」とは、資本関係がないものとする）は、職員（正社員をいう。）を登録する。",
      "「申請」の欄に記入する。",
      "詳しくは以下のとおりとする。",
      "画面に『「管理者」とは、責任者をいう。』と表示する。",
      "画面に『以下「甲」という。』と表示する。",
      "画面に『会社（以下「甲」という。）』と表示する。",
      '画面に"「管理者」とは、責任者をいう。"と表示する。',
      "画面に“「管理者」とは、責任者をいう。”と表示する。",
      "画面に｢用語の説明。「管理者」とは、責任者をいう。｣と表示する。",
      "画面に〝「管理者」とは、責任者をいう。〟と表示する。",
      "「管理者」とは、責任者をいう。』",
      "「管理者」とは、責任者をいう。」と表示する。",
    ].forEach((text) => assert.deepEqual(terms(text), [], text));
  });
});

describe("defined term candidates: repeats and long text", () => {
  it("asks once per term, from its first definition, keeping each distinct term", () => {
    const text = "「甲」とは、Aをいう。「乙」とは、Bをいう。「甲」とは、Cをいう。";
    assert.deepEqual(terms(text), ["甲", "乙"]);
    assert.equal(excerpts(text)[0], "「甲」とは、Aをいう");
  });

  it("turns many distinct definitions into questions quickly", () => {
    const text = Array.from(
      { length: MANY_TERMS },
      (__unused, at) => `「用語${at}」とは、対象をいう。`,
    ).join("");
    const started = performance.now();
    assert.equal(candidatesToQuestions(definedTermCandidates(article(text))).length, MANY_TERMS);
    assert.ok(performance.now() - started < LONG_TEXT_BUDGET_MS);
  });

  it("stays fast on long text without a definition", () => {
    const started = performance.now();
    definedTermCandidates(article(`${"甲".repeat(LONG_TEXT_LENGTH)}。`));
    definedTermCandidates(article("（以下".repeat(LONG_TEXT_LENGTH)));
    definedTermCandidates(article("「甲」とは".repeat(LONG_TEXT_REPEATS)));
    assert.ok(performance.now() - started < LONG_TEXT_BUDGET_MS);
  });
});

const state: { tokenize: Tokenize } = { tokenize: () => [] };

before(async () => {
  state.tokenize = await createTokenizer();
});

const definitionQuestions = (text: string): string[] =>
  detectCandidates(splitArticles(text), state.tokenize)
    .filter(({ kind }) => kind === "defined_term")
    .map(({ question }) => question);

describe("defined term candidates in the detector", () => {
  it("reach the questions asked without a language model, with their article", () => {
    const text = [
      "第1条 「対象者」とは、正社員及び契約社員をいう。",
      "第2条 社員は、申請書を会社に提出する。",
    ].join("\n");
    const questions = candidatesToQuestions(detectCandidates(splitArticles(text), state.tokenize))
      .filter(({ kind }) => kind === "defined_term")
      .map((question) => [question.articles.join(","), question.question]);
    assert.deepEqual(questions, [
      ["第1条", "「対象者」は、決めた文に書いてある範囲では、ここで決めた意味で使いますか？"],
    ]);
  });

  it("does not end a definition at the end of a line", () => {
    const text = ["第1条 「職員」とは、役員をいう", "ものではない。"].join("\n");
    const kinds = detectCandidates(splitArticles(text), state.tokenize).map(({ kind }) => kind);
    assert.equal(kinds.includes("defined_term"), false);
  });

  it("keeps a definition open across a line end", () => {
    const text = [
      "第1条 第三者とは、契約当事者である「甲」及び",
      "「乙」とは、一切の利害関係を有しない者をいう。「丙」とは、仲介者をいう。",
    ].join("\n");
    const terms = definitionQuestions(text);
    assert.equal(terms.length, 1);
    assert.match(terms[0], /「丙」/);
  });
});

describe("defined term candidates across lines", () => {
  it("does not start a sentence at a wrapped line", () => {
    [
      [
        "第1条 第三者とは、契約当事者（法人を",
        "含む。）である「甲」及び「乙」とは、一切の利害関係を有しない者をいう。",
      ],
      [
        "第1条 第三者と",
        "は、契約当事者である「甲」及び「乙」とは、一切の利害関係を有しない者をいう。",
      ],
      ["第1条 「第三者」とは、当事者である", "「乙」とは、一切の利害関係を有しない者をいう。"],
      ["第1条 本規程は、次の者（法人を", "含む。「乙」とは、仲介者をいう。）に適用する。"],
      [
        "第1条 「第三者」とは、",
        "（本契約の締結日現在）",
        "「乙」とは、一切の利害関係を有しない者をいう。",
      ],
    ].forEach((lines) => {
      const text = [...lines, "第2条 「丙」とは、仲介者をいう。"].join("\n");
      const questions = detectCandidates(splitArticles(text), state.tokenize)
        .filter(({ kind }) => kind === "defined_term")
        .map(({ question }) => question);
      assert.equal(questions.length, 1, text);
      assert.match(questions[0], /「丙」/);
    });
  });

  it("starts a sentence after a heading line or a line that ended one", () => {
    const text = ["（定義）", "「職員」とは、社員をいう。", "「役員」とは、取締役をいう。"].join(
      "\n",
    );
    const questions = definitionQuestions(text);
    assert.equal(questions.length, 2);
  });
});

describe("defined term candidates inside quotations across lines", () => {
  it("does not start a sentence at an item that continues the line before", () => {
    const text = [
      "第1条 第三者とは、契約当事者である①「甲」及び",
      "②「乙」とは、一切の利害関係を有しない者をいう。",
      "③「職員」とは、社員をいう。",
    ].join("\n");
    assert.deepEqual(definitionQuestions(text), [
      "「職員」は、決めた文に書いてある範囲では、ここで決めた意味で使いますか？",
    ]);
  });

  it("does not close a quotation at an apostrophe inside a word", () => {
    const text = [
      "第1条 画面に«Don’t forget.",
      "当社（以下「甲」という。）",
      "以上»と表示する。「職員」とは、社員をいう。",
    ].join("\n");
    assert.deepEqual(definitionQuestions(text), [
      "「職員」は、決めた文に書いてある範囲では、ここで決めた意味で使いますか？",
    ]);
  });

  it("keeps a quotation open past a closer of another kind", () => {
    const text = [
      "第1条 画面に『閉じ角括弧「]」を入力する。",
      "当社（以下「甲」という。）",
      "以上』と表示する。「職員」とは、社員をいう。",
    ].join("\n");
    assert.deepEqual(definitionQuestions(text), [
      "「職員」は、決めた文に書いてある範囲では、ここで決めた意味で使いますか？",
    ]);
  });

  it("skips a definition inside a quotation spanning three lines", () => {
    const text = [
      "第1条 画面には次の説明を表示する。『用語の説明。",
      "当社（以下「甲」という。）",
      "「管理者」とは、責任者をいう。",
      "以上』と表示する。「職員」とは、社員をいう。",
    ].join("\n");
    const questions = definitionQuestions(text);
    assert.deepEqual(questions, [
      "「職員」は、決めた文に書いてある範囲では、ここで決めた意味で使いますか？",
    ]);
  });

  it("skips a definition inside a quotation continued from the line before", () => {
    const text = [
      "第1条 画面には次の説明を表示する。『用語の説明",
      "「管理者」とは、責任者をいう。』と表示する。「職員」とは、社員をいう。",
    ].join("\n");
    const questions = definitionQuestions(text);
    assert.deepEqual(questions, [
      "「職員」は、決めた文に書いてある範囲では、ここで決めた意味で使いますか？",
    ]);
  });
});
