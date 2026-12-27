import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { detectCandidates, type Tokenize } from "../src/core/detect.js";
import { createTokenizer } from "../src/node/tokenizer.js";

const state: { tokenize: Tokenize } = { tokenize: () => [] };

before(async () => {
  state.tokenize = await createTokenizer();
});

const candidatesOf = (text: string, kind: string) =>
  detectCandidates(splitArticles(`第1条 ${text}`), state.tokenize).filter(
    (candidate) => candidate.kind === kind,
  );

const excerptsOf = (text: string, kind: string): string[] =>
  candidatesOf(text, kind).map((candidate) => candidate.excerpt);

const ALLOWING_OPTIONS = ["いつでもしてよい（条件はない）", "してよい条件を書き足す"];
const OPTIONAL_OPTIONS = ["手続きや行為そのものがなく、誰もしない", "してもしなくてもよい"];

const expectExcerpts = (cases: [string, string[]][], kind: string): void => {
  cases.forEach(([text, excerpts]) => {
    assert.deepEqual(excerptsOf(text, kind), excerpts, text);
  });
};

describe("a proviso named elsewhere, and a permission that ends a sentence", () => {
  it("asks about ただし before a noun, but not about a cited ただし書", () => {
    expectExcerpts(
      [
        ["ただし書面による申請は不要とする。", ["ただし"]],
        ["但し書類に不備がある場合は返却する。", ["但し"]],
        ["ただし書類は返却しない。", ["ただし"]],
        ["但し書面で申請する。", ["但し"]],
        ["ただし書留で送付する。", ["ただし"]],
        ["但し書式は自由とする。", ["但し"]],
        ["前項ただし書に定める場合", []],
        ["同項但し書後段の場合", []],
        ["同項但し書前段の場合", []],
        ["前項ただし書。", []],
        ["前項但し書。", []],
        ["本条ただし書及び次条を適用する。", []],
        ["前項ただし書きの場合", []],
        ["前項但し書きの場合", []],
        ["前項但し書を準用する。", []],
        ["襟をただして聞く。", []],
        ["ただしばらく待つ。", []],
        ["ただしばらく待つ。前項ただし書に従う。但し、別に定める。", ["但し"]],
        ["ただし、休日を除く。前項ただし書に従う。", ["ただし"]],
        ["前項ただし書に従う。日曜を除き、ただし祝日は働く。", ["除き"]],
        ["ただし書き込みは禁止する。", ["ただし"]],
        ["但し書き直しは認める。", ["但し"]],
        ["ただし書き方は自由とする。", ["ただし"]],
        ["ただし書籍は対象外とする。", ["ただし"]],
        ["前項ただし書の規定による。", []],
        ["前項但し書の規定による。", []],
        ["同項ただし書きの場合も同じとする。", []],
        ["前項但書の場合も同じとする。", []],
      ],
      "exception",
    );
  });

  it("asks about 差し支えない only where it ends the sentence", () => {
    expectExcerpts(
      [
        ["写しで提出しても差し支えない。", ["差し支えない"]],
        ["写しで提出しても差支えありません。", ["差支えありません"]],
        ["写しで提出しても差支えない。", ["差支えない"]],
        ["写しで提出しても差し支えありません。", ["差し支えありません"]],
        ["写しで提出しても何ら差し支えありません。", ["差し支えありません"]],
        ["業務の遂行に差し支えありません。", ["差し支えありません"]],
        ["写しで提出しても差し支えない（第２条）。", ["差し支えない"]],
        ["写しで提出しても差し支えないものとする。", ["差し支えないものとする"]],
        ["写しで提出しても差し支えない", ["差し支えない"]],
        ["差し支えない場合は省略する。", []],
      ],
      "permission",
    );
  });
});

describe("what sets something aside (exception)", () => {
  it("asks about the written exceptions", () => {
    expectExcerpts(
      [
        ["社長が認めた場合は、この限りでない。", ["この限りでない"]],
        ["前項の場合は、その限りではない。", ["その限りではない"]],
        ["承認した場合は、この限りにあらず。", ["この限りにあらず"]],
        ["日帰りを除き、申請する。", ["除き"]],
        ["申請する。ただし、日帰りは申請しない。", ["ただし"]],
      ],
      "exception",
    );
  });

  it("takes every other 限り as limiting the rule, on purpose", () => {
    expectExcerpts(
      [
        ["緊急の場合に限り、事後申請を認める。", ["限り"]],
        ["支障のない限りにおいて、兼業を認める。", ["限り"]],
        ["法令が認める限りにおいて、第三者に提供する。", ["限り"]],
        ["本契約が有効である限り、利用できる。", ["限り"]],
        ["本人確認を行うことができる限りにおいて、代理の申請を認める。", ["限り"]],
        ["本人確認ができる限りは、代理の申請を受け付ける。", ["限り"]],
        ["本人確認を行うことができる限り、代理の申請を認める。", ["限り"]],
        ["本人確認ができる限り、代理人による申請を認める。", ["限り"]],
        ["本人の同意を確認できる限りで、第三者への提供を認める。", ["限り"]],
        ["本人の同意を確認できる限り、第三者への提供を認める。", ["限り"]],
        ["本特例は、一回限りの措置とする。", ["限り"]],
      ],
      "exception",
    );
  });

  it("does not take 「できる限り」 and its kind for an exception", () => {
    expectExcerpts(
      [
        ["利用者はできる限り正確な情報を登録する。", []],
        ["出来る限り早く報告する。", []],
        ["利用者はできる限り、正確な情報を登録する。", []],
        ["可能な限り早く報告する。", []],
        ["限りなく早く報告する。", []],
        ["募集人数には限りがある。", []],
        ["数に限りのある商品は先着順とする。", []],
        ["記載事項をできる限りはっきりと記入する。", []],
        ["可能な限りは迅速な対応に努める。", []],
        ["利用者はできる限りは正確な情報を登録する。", []],
      ],
      "exception",
    );
  });
});

const ALLOWING_SENTENCES: [string, string[]][] = [
  ["当社は料金を変更することができる。", ["ことができる"]],
  ["当社は料金を変更できるものとする。", ["できるものとする"]],
  ["社員は休暇を取得できる。", ["できる"]],
  ["社員は申請してもよい。", ["てもよい"]],
  ["社員は休憩時間中に外出してもよいです。", ["てもよいです"]],
  ["当社は料金を変更することができるものとします。", ["ことができるものとします"]],
  ["当社は料金を変更できるものとします。", ["できるものとします"]],
  ["利用者は退会することができます。", ["ことができます"]],
  ["社員は有給休暇を取得することができる（半日単位を含む）。", ["ことができる"]],
  ["社員は有給休暇を取得することができる(年5日まで)。", ["ことができる"]],
  ["社員は有給休暇を取得できる （年5日まで）。", ["できる"]],
  ["社員は有給休暇を取得してもよいこととする。", ["てもよいこととする"]],
  ["当社は料金を変更することができることとします。", ["ことができることとします"]],
];

const NOT_ALLOWING_SENTENCES: [string, string[]][] = [
  ["利用者はできる限り正確な情報を登録する。", []],
  ["できるだけ早く報告する。", []],
  ["社員は休暇を取得できない。", []],
  ["申請できる者は社員とする。", []],
  ["申請できます者", []],
  ["変更することができますので、ご確認ください。", []],
  ["申請できる（本人確認済みの）者に限る。", []],
  ["申請できる(本人確認済みの)者に限る。", []],
  ["申請することができる者は社員とする。", []],
  ["本人を確認することができる書類を提出する。", []],
  ["記録を閲覧することができるようにする。", []],
  ["本人確認ができる、写真付きの書類を出す。", []],
  ["申請することができ、承認を受ける。", []],
];

describe("what allows something (permission)", () => {
  it("asks about a sentence that ends in allowing something", () => {
    expectExcerpts(ALLOWING_SENTENCES, "permission");
  });

  it("takes only a sentence that ends in it as a permission, on purpose", () => {
    expectExcerpts(NOT_ALLOWING_SENTENCES, "permission");
  });

  it("asks about what a thing must allow too, on purpose (the question may not fit)", () => {
    expectExcerpts(
      [
        ["領収書は、支払日及び金額が確認できるものとする。", ["できるものとする"]],
        ["本人確認書類は、住所を確認することができるものとする。", ["ことができるものとする"]],
      ],
      "permission",
    );
  });

  it("asks about every permission in a line, whichever comes first", () => {
    expectExcerpts(
      [
        ["社員は休暇を取得できる。会社は申請を拒否することができる。", ["できる", "ことができる"]],
        ["会社は申請を拒否することができる。社員は休暇を取得できる。", ["ことができる", "できる"]],
        ["日帰りは申請を要しない。私用は報告しなくてよい。", ["要しない", "しなくてよい"]],
        ["社員は欠勤の理由を述べなくてもよい。", ["なくてもよい"]],
      ],
      "permission",
    );
  });

  it("asks when an allowing sentence holds, not whether it forbids", () => {
    const [candidate] = candidatesOf("当社は料金を変更できるものとする。", "permission");
    assert.equal(candidate.question, "「できるものとする」は、いつでもそうしてよいのですか？");
    assert.deepEqual(candidate.options, ALLOWING_OPTIONS);
    const [allowed] = candidatesOf("社員は申請してもよい。", "permission");
    assert.deepEqual(allowed.options, ALLOWING_OPTIONS);
  });

  it("asks once, whether it forbids, about what need not be done", () => {
    const candidates = candidatesOf("社員は申請しなくてもよい。", "permission");
    assert.deepEqual(
      candidates.map((candidate) => [candidate.excerpt, candidate.options]),
      [["しなくてもよい", OPTIONAL_OPTIONS]],
    );
    const polite = candidatesOf("社員は外出しなくてもよいです。", "permission");
    assert.deepEqual(
      polite.map((candidate) => candidate.excerpt),
      ["しなくてもよい"],
    );
  });
});

describe("what is left to someone's judgement, read by its words", () => {
  it("takes the whole act: a suffix, a prefix, and a verb after て", () => {
    expectExcerpts(
      [
        ["一部を有料化することがある。", ["有料化することがある"]],
        ["会員を再登録することがある。", ["再登録することがある"]],
        ["契約を解除させていただくことがあります。", ["解除させていただくことがあります"]],
        ["本を読んでいただくことがある。", ["読んでいただくことがある"]],
        ["通知は翌月になって行うことがある。", ["行うことがある"]],
        ["当社は事情が変わって取り消すことがある。", ["取り消すことがある"]],
        ["当社は対象外とすることがある。", ["対象外とすることがある"]],
        ["当社は料金を０円とすることがある。", ["０円とすることがある"]],
        ["料金を２割引とすることがある。", ["２割引とすることがある"]],
        ["区分を第１号とすることがある。", ["第１号とすることがある"]],
        ["毎月２回通知することがある。", ["通知することがある"]],
      ],
      "discretion",
    );
  });

  it("does not ask about other endings, states, or what happens to a subject", () => {
    expectExcerpts(
      [
        ["当社は停止することがありません。", []],
        ["当社は停止することがありました。", []],
        ["当社は停止することがあった。", []],
        ["停止することがあり、通知する。", []],
        ["会社は契約を打ち切ることがあるわけではない。", []],
        ["当社は研修を行うことがありますか？", []],
        ["当社は研修を行うことがあるか。", []],
        ["当社は通知することがあります？", []],
        ["当社は通知することがあります?", []],
        ["停止することがあれば連絡する。", []],
        ["本を読んだことがある。", []],
        ["会費は高くなることがある。", []],
        ["利用出来ないことがある。", []],
        ["利用を停止していることがある。", []],
        ["書類はそこにあることがある。", []],
        ["通信が長期化することがあります。", []],
        ["データが破損してしまうことがあります。", []],
      ],
      "discretion",
    );
  });
});

describe("what is left to someone's judgement, where several share words", () => {
  it("counts the same words twice in one sentence as two places", () => {
    const questions = candidatesOf(
      "当社は点検を行うことがあるが、研修を行うことがある。",
      "discretion",
    ).map((candidate) => candidate.question);
    assert.deepEqual(questions, [
      "「当社は点検を行うことがあるが、研修を行うことがある。」の「行うことがある」は、どんなときにそうしますか？（1か所目）",
      "「当社は点検を行うことがあるが、研修を行うことがある。」の「行うことがある」は、どんなときにそうしますか？（2か所目）",
    ]);
  });

  it("counts the same words as written, even where one of them is not asked", () => {
    const questions = candidatesOf(
      "会社が行うことがあるが、点検を行うことがあるほか、研修を行うことがある。",
      "discretion",
    ).map((candidate) => candidate.question.slice(-7));
    assert.deepEqual(questions, ["？（2か所目）", "？（3か所目）"]);
    const alone = candidatesOf("会社が行うことがあるが、点検を行うことがある。", "discretion");
    assert.deepEqual(
      alone.map((candidate) => candidate.question),
      [
        "「会社が行うことがあるが、点検を行うことがある。」の「行うことがある」は、どんなときにそうしますか？（2か所目）",
      ],
    );
    const afterOther = candidatesOf(
      "当社は停止することがあるが、点検を行うことがあるほか、研修を行うことがある。",
      "discretion",
    ).map((candidate) => candidate.question.slice(-7));
    assert.deepEqual(afterOther, ["そうしますか？", "？（1か所目）", "？（2か所目）"]);
  });
});

describe("what is left to someone's judgement, and the order of the questions", () => {
  it("quotes the sentence when the same words are written in another sentence, asked or not", () => {
    [
      "会社が行うことがある。点検を行うことがある。",
      "研修を行うことがありますか。点検を行うことがあります。",
      "当社は停止することがある。点検をすることがある。",
    ].forEach((text) => {
      const asked = candidatesOf(text, "discretion").filter((candidate) =>
        candidate.question.includes("点検"),
      );
      assert.equal(asked.length, 1, text);
    });
  });

  it("quotes other excerpts as written, not with cited provisos blanked out", () => {
    assert.deepEqual(excerptsOf("全員が前項ただし書に該当しない。", "negation_scope"), [
      "全員が前項ただし書に該当しない",
    ]);
  });

  it("quotes the sentence for a complement with と, so a range stays visible", () => {
    const [range] = candidatesOf(
      "当社は試用期間を３か月から６か月とすることがある。",
      "discretion",
    );
    assert.equal(
      range?.question,
      "「当社は試用期間を３か月から６か月とすることがある。」の「６か月とすることがある」は、どんなときにそうしますか？",
    );
  });

  it("asks about permissions, then exceptions, then decisions in one article", () => {
    const kinds = detectCandidates(
      splitArticles("第1条 当社は停止することがある。ただし、日帰りは除く。写しでも差し支えない。"),
      state.tokenize,
    )
      .filter((candidate) => ["permission", "exception", "discretion"].includes(candidate.kind))
      .map((candidate) => candidate.kind);
    assert.deepEqual(kinds, ["permission", "exception", "discretion"]);
  });

  it("asks about exceptions before decisions in one article", () => {
    const kinds = detectCandidates(
      splitArticles("第1条 当社は停止することがある。ただし、日帰りは除く。"),
      state.tokenize,
    )
      .filter((candidate) => ["exception", "discretion"].includes(candidate.kind))
      .map((candidate) => candidate.kind);
    assert.deepEqual(kinds, ["exception", "discretion"]);
  });

  it("quotes the sentence when two acts share the same words", () => {
    const questions = candidatesOf(
      "当社は点検を行うことがある。研修を行うことがある。研修を行うことがある。",
      "discretion",
    ).map((candidate) => candidate.question);
    assert.deepEqual(questions, [
      "「当社は点検を行うことがある。」の「行うことがある」は、どんなときにそうしますか？",
      "「研修を行うことがある。」の「行うことがある」は、どんなときにそうしますか？",
    ]);
  });
});

describe("what is left to someone's judgement, one question for each act", () => {
  it("asks about every act in an article, in one sentence or several", () => {
    expectExcerpts(
      [
        [
          "当社は料金を下げることがあるが、利用を停止することがある。",
          ["下げることがある", "停止することがある"],
        ],
        [
          "処理を遅らせることがあります。当社は利用を停止することがある。",
          ["遅らせることがあります", "停止することがある"],
        ],
        ["料金を下げることがある。料金を下げることがある。", ["下げることがある"]],
        [
          "当社は料金を下げることがあるが上げることがある。",
          ["下げることがある", "上げることがある"],
        ],
      ],
      "discretion",
    );
  });

  it("does not ask when the act has its own subject marked by が, even a person's", () => {
    expectExcerpts(
      [
        ["上長が行うことがある。", []],
        ["会社が取り消すことがある。", []],
      ],
      "discretion",
    );
  });
});

describe("what is left to someone's judgement (discretion)", () => {
  it("asks when someone does what they may do", () => {
    expectExcerpts(
      [
        ["当社は利用を停止することがある。", ["停止することがある"]],
        ["会社は社員を退職させることがある。", ["退職させることがある"]],
        ["当社は点検を行うことがある。", ["行うことがある"]],
        ["業務の変更を命ずることがある。", ["命ずることがある"]],
        ["休日を他の日と振り替えることがある。", ["振り替えることがある"]],
        ["他の職務に就かせることがある。", ["就かせることがある"]],
        ["退職金の一部を支給しないことがある。", ["支給しないことがある"]],
        ["当社は利用を停止することがあります。", ["停止することがあります"]],
        ["それをすることがある。", ["することがある"]],
        ["契約をすることがある。", ["することがある"]],
        ["会社は登録を取り消すことがある。", ["取り消すことがある"]],
        ["申請を受け付けないことがある。", ["受け付けないことがある"]],
        ["契約を打ち切ることがある。", ["打ち切ることがある"]],
        ["毎月１回行うことがある。", ["行うことがある"]],
        ["減給又は出勤停止とすることがある。", ["出勤停止とすることがある"]],
        ["時季を指定して取得させることがあります。", ["取得させることがあります"]],
        ["データをバックアップすることがあります。", ["バックアップすることがあります"]],
        ["申請をことわることがある。", ["ことわることがある"]],
      ],
      "discretion",
    );
    const [candidate] = candidatesOf("当社は利用を停止することがある。", "discretion");
    assert.equal(candidate.question, "「停止することがある」は、どんなときにそうしますか？");
    assert.deepEqual(candidate.options, [
      "条件を書き足す",
      "決めた条件はない（その時の判断に任せる）",
    ]);
  });

  it("does not ask about a past or a mishap", () => {
    expectExcerpts(
      [
        ["当社は利用を停止する。", []],
        ["懲戒処分を受けたことがある者は申告する。", []],
        ["通信環境により、接続が切れることがある。", []],
        ["遅延が生じることがあります。", []],
        ["システムが利用できなくなることがあります。", []],
        ["研修を受けたことがあります。", []],
        ["障害が発生することがあります。", []],
        ["手続に時間がかかることがあります。", []],
        ["サービスを利用できないことがあります。", []],
        ["", []],
      ],
      "discretion",
    );
  });
});
