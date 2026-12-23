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

const asked = (...sentences: string[]): [string, string[]][] =>
  conjunctionCandidates(ARTICLE, sentences).map(({ question, options }) => [question, options]);

describe("conjunction scope candidates", () => {
  it("offers the two groupings of a mixed phrase in the document's own words", () => {
    assert.deepEqual(asked("社員は、申請書及び領収書又は証明書を提出する。"), [
      [
        "「申請書及び領収書又は証明書」は、どこで区切って読みますか？",
        [
          "「申請書」と「領収書」の両方か、「証明書」（少なくとも一方）",
          "「申請書」と、「領収書」か「証明書」の少なくとも一方",
        ],
      ],
    ]);
    assert.deepEqual(asked("会社は、出張又は研修及び会議に参加させる。")[0]?.[1], [
      "「出張」か、「研修」と「会議」の両方（少なくとも一方）",
      "「出張」か「研修」の少なくとも一方と、「会議」",
    ]);
  });

  it("names quoted operands without their quotation marks", () => {
    assert.deepEqual(asked("社員は、「申請書」及び「領収書」又は「証明書」を出す。")[0]?.[1], [
      "「申請書」と「領収書」の両方か、「証明書」（少なくとも一方）",
      "「申請書」と、「領収書」か「証明書」の少なくとも一方",
    ]);
  });

  it("reads 並びに and 又は as the larger break, and asks the general question for longer phrases", () => {
    assert.deepEqual(asked("会社は、旅費及び日当並びに宿泊料を支給する。"), [
      [
        "「旅費及び日当並びに宿泊料」は、どこで区切って読みますか？",
        [DRAFTING_RULE, OTHER_GROUPING],
      ],
    ]);
    assert.deepEqual(asked("会社は、A若しくはB又はCを支給する。")[0]?.[1], [
      DRAFTING_RULE,
      OTHER_GROUPING,
    ]);
    assert.deepEqual(asked("会社は、A及びB又はC並びにDを支給する。"), [
      ["「A及びB又はC並びにD」は、どこで区切って読みますか？", [DRAFTING_RULE, OTHER_GROUPING]],
    ]);
  });
});

describe("conjunction scope candidates: what is not asked, and order", () => {
  it("does not ask about one connector, a repeated one, separate phrases or a quotation", () => {
    [
      "売上又は費用を報告する。",
      "旅費及び日当及び宿泊料を支給する。",
      "社員及び契約社員は、出張又は研修のときに申請する。",
      "社員及び契約社員が出張又は研修をする。",
      "退職又は休職（以下この号及び次項において「退職等」という。）",
      "画面に「申請書及び領収書又は証明書」と表示する。",
      "「研究及び開発又は調査」という欄に記入する。",
    ].forEach((sentence) => assert.deepEqual(asked(sentence), [], sentence));
  });

  it("does not ask about connectors inside a quotation, across sentences or straight quotes", () => {
    assert.deepEqual(
      asked("画面に「次のいずれか。", "申請書及び領収書又は証明書」と表示する。"),
      [],
    );
    assert.deepEqual(asked("社員は、申請書又は「研究及び開発」を選ぶ。"), []);
    assert.deepEqual(asked('画面に"申請書及び領収書又は証明書"と表示する。'), []);
    assert.deepEqual(asked("画面に＂申請書及び領収書又は証明書＂と表示する。"), []);
    assert.equal(
      asked('入力欄に「"」を入力する。', "申請書及び領収書又は証明書を提出する。").length,
      1,
    );
    assert.equal(
      asked('画面に"「"と表示する。', "申請書及び領収書又は証明書を提出する。").length,
      1,
    );
  });

  it("puts the or inside the and first only for 並びに with 若しくは", () => {
    assert.equal(
      asked("会社は、A並びにB若しくはCを支給する。")[0]?.[1][0],
      "「A」と、「B」か「C」の少なくとも一方",
    );
    assert.equal(
      asked("会社は、A若しくはB並びにCを支給する。")[0]?.[1][0],
      "「A」か「B」の少なくとも一方と、「C」",
    );
    assert.equal(
      asked("会社は、A及びB又はCを支給する。")[0]?.[1][0],
      "「A」と「B」の両方か、「C」（少なくとも一方）",
    );
  });
});

describe("conjunction scope candidates: longer phrases", () => {
  it("reads past に掲げる inside the listed items", () => {
    const sentence =
      "法第16条各号若しくは法第29条第1項各号に掲げる事由又はこれらに準ずる事由により退職した場合";
    assert.deepEqual(
      asked(`${sentence}。`).map(([question]) => question),
      [
        "「法第16条各号若しくは法第29条第1項各号に掲げる事由又はこれら」は、どこで区切って読みますか？",
      ],
    );
  });

  it("stays fast on a long quoted sentence", () => {
    const started = performance.now();
    assert.deepEqual(asked(`「${"A及びB又はC、".repeat(LONG_PHRASES)}」`), []);
    assert.ok(performance.now() - started < LONG_TEXT_BUDGET_MS);
  });

  it("asks once per sentence", () => {
    assert.equal(asked("A及びB又はC。").length, 1);
    assert.equal(asked("A及びB又はC。", "D並びにE及びF。").length, 2);
    assert.deepEqual(
      asked("A及びB又はC、D並びにE若しくはF。").map(([question]) => question),
      ["「A及びB又はC」は、どこで区切って読みますか？"],
    );
  });
});

const state: { tokenize: Tokenize } = { tokenize: () => [] };

before(async () => {
  state.tokenize = await createTokenizer();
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
        "「申請書及び領収書又は証明書」は、どこで区切って読みますか？",
      ],
    ]);
  });
});
