import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { splitArticles, type Article } from "../src/core/articles.js";
import { conjunctionCandidates } from "../src/core/conjunctionCandidates.js";
import { detectCandidates, type Tokenize } from "../src/core/detect.js";
import { candidatesToQuestions } from "../src/core/questions.js";
import { createTokenizer } from "../src/node/tokenizer.js";

const ARTICLE: Article = { label: "第1条", text: "" };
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

  it("asks once per sentence", () => {
    assert.equal(asked("A及びB又はC。").length, 1);
    assert.equal(asked("A及びB又はC。", "D並びにE及びF。").length, 2);
    assert.equal(asked("A及びB又はC、D並びにE及びF。").length, 1);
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
      ["第1条", "defined_term", "「対象者」は、この文章の中では、ここで決めた意味で使いますか？"],
      [
        "第2条",
        "conjunction_scope",
        "「申請書及び領収書又は証明書」は、どこで区切って読みますか？",
      ],
    ]);
  });
});
