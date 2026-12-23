import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { splitArticles, type Article } from "../src/core/articles.js";
import { conjunctionCandidates } from "../src/core/conjunctionCandidates.js";
import { detectCandidates, type Tokenize } from "../src/core/detect.js";
import { candidatesToQuestions } from "../src/core/questions.js";
import { createTokenizer } from "../src/node/tokenizer.js";

const ARTICLE: Article = { label: "第1条", text: "" };
const LONG_PHRASES = 20_000;
const LONG_TEXT_BUDGET_MS = 2_000;
const DRAFTING_RULE =
  "「並びに」「又は」を大きな区切り、「及び」「若しくは」を小さな区切りとして読む";
const OTHER_GROUPING = "別の区切り方で読む（どこで区切るかを書き足す）";
const GROUP_FIRST = (word: string): string => `「${word}」でつないだものを先にひとまとまりにする`;

const asked = (...sentences: string[]): [string, string[]][] =>
  conjunctionCandidates(ARTICLE, sentences).map(({ question, options }) => [question, options]);

describe("conjunction scope candidates", () => {
  it("quotes the whole sentence and offers the smaller connector first", () => {
    const sentence = "社員は、申請書及び領収書又はこれらに代わる書類を提出する。";
    assert.deepEqual(asked(sentence), [
      [
        `「${sentence}」で、「及び」「又は」は、どこで区切って読みますか？`,
        [GROUP_FIRST("及び"), GROUP_FIRST("又は")],
      ],
    ]);
  });

  it("puts the or first only for 並びに with 若しくは, where 並びに is the larger break", () => {
    assert.deepEqual(asked("会社は、A並びにB若しくはCを支給する。")[0]?.[1], [
      GROUP_FIRST("若しくは"),
      GROUP_FIRST("並びに"),
    ]);
    assert.deepEqual(asked("会社は、A若しくはB並びにCを支給する。")[0]?.[1], [
      GROUP_FIRST("若しくは"),
      GROUP_FIRST("並びに"),
    ]);
    assert.deepEqual(asked("会社は、A又はB及びCを支給する。")[0]?.[1], [
      GROUP_FIRST("及び"),
      GROUP_FIRST("又は"),
    ]);
  });

  it("reads 並びに and 又は as the larger break for one family", () => {
    assert.deepEqual(asked("会社は、旅費及び日当並びに宿泊料を支給する。"), [
      [
        "「会社は、旅費及び日当並びに宿泊料を支給する。」で、「及び」「並びに」は、どこで区切って読みますか？",
        [DRAFTING_RULE, OTHER_GROUPING],
      ],
    ]);
    assert.deepEqual(asked("会社は、A若しくはB又はCを支給する。")[0]?.[1], [
      DRAFTING_RULE,
      OTHER_GROUPING,
    ]);
  });

  it("does not ask about three connectors, where the drafting rule leaves groupings open", () => {
    [
      "A及びB又はC並びにDを支給する。",
      "A及びB若しくはC及びDを提出する。",
      "A並びにB又はC並びにDを提出する。",
    ].forEach((sentence) => assert.deepEqual(asked(sentence), [], sentence));
  });
});

describe("conjunction scope candidates: what is not asked", () => {
  it("does not ask about one connector, a repeated one or separate phrases", () => {
    [
      "売上又は費用を報告する。",
      "旅費及び日当及び宿泊料を支給する。",
      "社員及び契約社員は、出張又は研修のときに申請する。",
      "社員及び契約社員が出張又は研修をする。",
      "退職又は休職（以下この号及び次項において「退職等」という。）",
      "氏名又は住所の文字の並びに誤りがある場合は、訂正する。",
    ].forEach((sentence) => assert.deepEqual(asked(sentence), [], sentence));
  });

  it("does not ask about connectors inside any kind of quotation, across sentences too", () => {
    [
      ["画面に「申請書及び領収書又は証明書」と表示する。"],
      ["「研究及び開発又は調査」という欄に記入する。"],
      ["社員は、申請書又は「研究及び開発」を選ぶ。"],
      ['画面に"申請書及び領収書又は証明書"と表示する。'],
      ["画面に＂申請書及び領収書又は証明書＂と表示する。"],
      ["画面に“申請書及び領収書又は証明書”と表示する。"],
      ["画面に「次のいずれか。", "申請書及び領収書又は証明書」と表示する。"],
    ].forEach((sentences) => assert.deepEqual(asked(...sentences), [], sentences.join("")));
  });

  it("closes a quotation that holds the other kind of quotation mark", () => {
    const next = "申請書及び領収書又は証明書を提出する。";
    assert.equal(asked('入力欄に「"」を入力する。', next).length, 1);
    assert.equal(asked('画面に"「"と表示する。', next).length, 1);
    assert.equal(asked("画面に“申請”と表示する。", next).length, 1);
  });
});

describe("conjunction scope candidates: no reading to offer first", () => {
  it("does not ask about a pair of one size or a sentence with an explicit choice", () => {
    [
      "A及びB若しくはCを提出する。",
      "A並びにB又はCを提出する。",
      "社員は、免許証又は旅券のいずれか一方及び申請書を提出する。",
      "社員は、申請書及び領収書又はこれらに代わる書類のいずれか一方を提出する。",
    ].forEach((sentence) => assert.deepEqual(asked(sentence), [], sentence));
  });

  it("does not ask about a piece that closes a quotation or parenthesis opened before it", () => {
    ["」", "』", "”"].forEach((mark) =>
      assert.deepEqual(asked(`申請書及び領収書又は証明書${mark}と表示する。`), [], mark),
    );
    assert.deepEqual(
      asked("申請書及び領収書又は証明書」と表示する。", "D及びE又はFを出す。").length,
      1,
    );
    assert.deepEqual(
      asked(
        "）説明（補足。",
        "申請書及び領収書又は証明書を提出する。",
        "その後に閉じる。）",
        "D及びE又はFを出す。",
      ).map(([question]) => question),
      ["「D及びE又はFを出す。」で、「及び」「又は」は、どこで区切って読みますか？"],
    );
  });
});

describe("conjunction scope candidates: longer phrases", () => {
  it("does not ask about a piece cut inside a parenthesis, and asks about the next whole sentence", () => {
    assert.deepEqual(
      asked("社員は、申請書（写しを含む。", "）又は領収書及び証明書を提出する。"),
      [],
    );
    assert.deepEqual(asked("前の文。", "）又は領収書及び証明書を提出する。"), []);
    assert.deepEqual(
      asked("A及びB又はC（原本に限る。", "）のいずれか一方を提出する。", "D及びE又はFを出す。").map(
        ([question]) => question,
      ),
      ["「D及びE又はFを出す。」で、「及び」「又は」は、どこで区切って読みますか？"],
    );
  });

  it("reads past に掲げる and に準ずる inside the listed items", () => {
    const sentence =
      "法第16条各号若しくは法第29条第1項各号に掲げる事由又はこれらに準ずる事由により退職した場合。";
    assert.equal(asked(sentence).length, 1);
    assert.equal(asked("申請書又は前項に準ずる書類及び写しを出す。").length, 1);
  });

  it("asks only when one phrase in the sentence joins different connectors", () => {
    assert.equal(asked("A及びB又はC。").length, 1);
    assert.equal(asked("A及びB又はC。", "D並びにE及びF。").length, 2);
    assert.deepEqual(asked("A及びB又はC、D並びにE若しくはF。"), []);
    assert.deepEqual(
      asked("申請書及び領収書又は証明書を提出し、旅費及び日当又は宿泊料を請求する。"),
      [],
    );
    assert.equal(
      asked("A及びB、C並びにD若しくはE。")[0]?.[0],
      "「A及びB、C並びにD若しくはE。」で、「並びに」「若しくは」は、どこで区切って読みますか？",
    );
  });

  it("stays fast on a long quoted sentence", () => {
    const started = performance.now();
    assert.deepEqual(asked(`「${"A及びB又はC、".repeat(LONG_PHRASES)}」`), []);
    assert.ok(performance.now() - started < LONG_TEXT_BUDGET_MS);
  });
});

const state: { tokenize: Tokenize } = { tokenize: () => [] };

before(async () => {
  state.tokenize = await createTokenizer();
});

describe("conjunction scope candidates: sentences cut inside a quotation", () => {
  it("skips a sentence cut inside a quotation and ignores a parenthesis inside a quotation", () => {
    const questions = (text: string): string[] =>
      detectCandidates(splitArticles(`第1条 ${text}`), state.tokenize)
        .filter(({ kind }) => kind === "conjunction_scope")
        .map(({ question }) => question);
    const quotedRule =
      "申請書及び領収書又は「原本を提出する。写しは認めない。」と記載した証明書のいずれか一方を提出する。";
    assert.deepEqual(questions(quotedRule), []);
    assert.deepEqual(questions(quotedRule.replace("提出する。写し", "提出する。　写し")), []);
    assert.deepEqual(questions("入力欄に「（」を入力する。A及びB又はCを提出する。次に進む。"), [
      "「A及びB又はCを提出する。」で、「及び」「又は」は、どこで区切って読みますか？",
    ]);
    assert.deepEqual(questions("申請書（写しを含む。A及びB又はCを提出する。"), []);
  });
});

describe("connector and definition candidates in the detector", () => {
  it("reach the questions asked without a language model, with their article", () => {
    const text = [
      "第1条 「対象者」とは、正社員及び契約社員をいう。",
      "第2条 社員は、申請書及び領収書又は証明書を会社に提出する。",
    ].join("\n");
    const candidates = detectCandidates(splitArticles(text), state.tokenize);
    const questions = candidatesToQuestions(candidates)
      .filter(({ kind }) => kind === "defined_term" || kind === "conjunction_scope")
      .map((question) => [question.articles.join(","), question.kind, question.question]);
    assert.deepEqual(questions, [
      [
        "第1条",
        "defined_term",
        "「対象者」は、決めた文に書いてある範囲では、ここで決めた意味で使いますか？",
      ],
      [
        "第2条",
        "conjunction_scope",
        "「社員は、申請書及び領収書又は証明書を会社に提出する。」で、「及び」「又は」は、どこで区切って読みますか？",
      ],
    ]);
  });
});
