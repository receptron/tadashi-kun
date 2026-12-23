import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import {
  actorChoices,
  detectCandidates,
  lastAction,
  mainVerb,
  type Tokenize,
} from "../src/core/detect.js";
import { createTokenizer } from "../src/node/tokenizer.js";
import { candidatesToQuestions } from "../src/core/questions.js";
import { examplePath } from "./helpers.js";

const state: { tokenize: Tokenize } = { tokenize: () => [] };

// One dictionary for the whole file: building it reads the kuromoji dictionary from disk.
before(async () => {
  state.tokenize = await createTokenizer();
});

// The answers to 「誰が」 for a one-line text, read with the real tokenizer.
const actorOptions = (text: string): string[] => actorChoices(text, [state.tokenize(text)]).subject;

const kinds = (text: string): string[] =>
  detectCandidates(splitArticles(text), state.tokenize).map(
    (candidate) => `${candidate.articles.join(",")}:${candidate.kind}`,
  );

describe("detectCandidates with the real tokenizer", () => {
  it("finds the ambiguities in the example rules", () => {
    const found = kinds(readFileSync(examplePath("出張規程.txt"), "utf8"));
    assert.ok(found.includes("第1条:missing_subject"));
    assert.ok(found.includes("第1条:missing_recipient"));
    assert.ok(found.includes("第3条:permission"));
    assert.ok(!found.includes("第3条:missing_subject"), "「要する」は誰がするかを聞く動詞ではない");
    assert.ok(!found.includes("第2条:missing_recipient"), "受け身の「申請された」で相手を聞かない");
  });

  it("does not ask for a subject or recipient that is written", () => {
    assert.deepEqual(kinds("第1条 社員は、出張する前に上長へ申請する。"), []);
  });

  it("tells obligation apart from negation", () => {
    assert.deepEqual(kinds("第1条 従業員は全員、研修に参加しなければならない。"), []);
    assert.deepEqual(kinds("第1条 従業員は全員、研修に参加しなくてはならない。"), []);
    assert.ok(kinds("第1条 社員は全員、休日に出勤しない。").includes("第1条:negation_scope"));
  });

  it("finds hedges and exceptions", () => {
    const found = kinds(
      "第1条 経費は、原則として翌月に精算する。\n第2条 ただし、社長が認めた場合はこの限りでない。",
    );
    assert.ok(found.includes("第1条:hedge"));
    assert.ok(found.includes("第2条:exception"));
  });

  it("returns nothing for empty text, text without verbs, and text in another language", () => {
    assert.deepEqual(kinds(""), []);
    assert.deepEqual(kinds("第1条 旅費規程。"), []);
    assert.deepEqual(kinds("Employees must apply in advance."), []);
  });

  it("finds the main verb, preferring the last one", () => {
    assert.equal(mainVerb(state.tokenize("出張する場合は、事前に申請する。")), "申請する");
    assert.equal(mainVerb(state.tokenize("旅費規程。")), null);
  });
});

describe("detectCandidates for wording beyond regulations", () => {
  it("finds vague deadlines, vague amounts and open lists", () => {
    const found = kinds(
      "第1条 社員は速やかに上長へ報告する。\n第2条 会社は旅費をおおむね支給する。\n第3条 社員は交通費等を精算する。",
    );
    assert.ok(found.includes("第1条:vague_deadline"));
    assert.ok(found.includes("第2条:vague_quantity"));
    assert.ok(found.includes("第3条:open_list"));
  });

  it("does not read 等 inside a word as an open list", () => {
    const found = kinds(
      "第1条 会社は社員を平等に扱う。\n第2条 会社は同等の手当を払う。\n第3条 社員は一等に乗車する。",
    );
    assert.ok(!found.some((kind) => kind.endsWith(":open_list")));
    assert.ok(kinds("第1条 社員は売上等を報告する。").includes("第1条:open_list"));
    assert.ok(kinds("第1条 社員は旅費などを精算する。").includes("第1条:open_list"));
  });

  it("asks once per distinct vague wording in an article", () => {
    const found = kinds("第1条 社員は速やかに申請し、直ちに上長へ報告する。");
    assert.equal(found.filter((kind) => kind === "第1条:vague_deadline").length, 2);
    const repeated = kinds("第1条 社員は速やかに申請し、速やかに上長へ報告する。");
    assert.equal(repeated.filter((kind) => kind === "第1条:vague_deadline").length, 1);
    const amounts = kinds("第1条 会社は旅費をおおむね支給し、日当を若干支給する。");
    assert.equal(amounts.filter((kind) => kind === "第1条:vague_quantity").length, 2);
    const same = kinds("第1条 会社は旅費を若干支給し、日当も若干支給する。");
    assert.equal(same.filter((kind) => kind === "第1条:vague_quantity").length, 1);
    assert.ok(kinds("第1条 社員は遅滞なく上長へ届け出る。").includes("第1条:vague_deadline"));
  });

  it("does not ask for a number where one is given or where 程度 means a degree", () => {
    const found = kinds(
      "第1条 会社は1万円相当の商品を贈る。\n第2条 社員は被害の程度を上長へ報告する。\n第3条 会社は100ポイント相当の商品を贈る。\n第4条 会社は10日分相当の手当を支給する。\n第5条 社員は1,000 円相当の商品を受け取る。",
    );
    assert.ok(!found.some((kind) => kind.endsWith(":vague_quantity")));
    assert.ok(kinds("第1条 会社は旅費を1万円程度支給する。").includes("第1条:vague_quantity"));
    assert.ok(kinds("第1条 会社は相当の費用を支給する。").includes("第1条:vague_quantity"));
    assert.ok(!kinds("第1条 会社は３万円相当の品を贈る。").includes("第1条:vague_quantity"));
    assert.ok(kinds("第1条 会社は数万円相当の商品を贈る。").includes("第1条:vague_quantity"));
    assert.ok(
      kinds("第1条 社員は1件ごとに相当の費用を負担する。").includes("第1条:vague_quantity"),
    );
    assert.ok(
      kinds("第1条 社員は一人につき相当の費用を負担する。").includes("第1条:vague_quantity"),
    );
  });

  it("still asks who acts when the only noun is a thing ending like a title", () => {
    assert.ok(kinds("第1条 仕様は別途定める。").includes("第1条:missing_subject"));
  });

  it("asks for the recipient after an adverb of time", () => {
    assert.ok(kinds("第1条 社員は早急に報告する。").includes("第1条:missing_recipient"));
    assert.ok(!kinds("第1条 社員は早急に上長へ報告する。").includes("第1条:missing_recipient"));
  });
});

describe("detectCandidates names lists and parties precisely", () => {
  it("names the list in an open-list question, so two lists get two answers", () => {
    const questions = detectCandidates(
      splitArticles("第1条 社員は旅費等を精算する。社員は書類等を保管する。"),
      state.tokenize,
    )
      .filter((candidate) => candidate.kind === "open_list")
      .map((candidate) => candidate.question);
    assert.deepEqual(questions, [
      "「社員は旅費等を精算する。」の「等」には、挙げたもの以外も入りますか？",
      "「社員は書類等を保管する。」の「等」には、挙げたもの以外も入りますか？",
    ]);
    const same = detectCandidates(
      splitArticles("第1条 社員は国内の旅費等と海外の旅費等を精算する。"),
      state.tokenize,
    ).filter((candidate) => candidate.kind === "open_list");
    assert.deepEqual(
      same.map((candidate) => candidate.question.replace(/^「[^」]*」の/, "")),
      [
        "「等」には、挙げたもの以外も入りますか？（1か所目）",
        "「等」には、挙げたもの以外も入りますか？（2か所目）",
      ],
    );
  });

  it("does not take 甲 after another word for a party", () => {
    assert.ok(kinds("第1条 別紙甲は上長へ提出する。").includes("第1条:missing_subject"));
  });
});

describe("detectCandidates on every party and time word", () => {
  it("asks who acts in a contract and offers the parties as the answers", () => {
    const [found] = detectCandidates(
      splitArticles("第1条 甲は、乙に業務の結果を報告する。"),
      state.tokenize,
    );
    assert.equal(found.question, "「報告する」のは誰ですか？");
    assert.ok(found.options.includes("甲") && found.options.includes("乙"));
    assert.ok(kinds("第1条 お客様は、当社に返品を申請する。").includes("第1条:missing_subject"));
  });

  it("never lets a customer or a contract party silence the question", () => {
    ["甲", "乙", "丙", "買主", "売主", "貸主", "借主", "顧客", "お客様"].forEach((party) => {
      const found = kinds(`第1条 ${party}は、会社に書類を提出する。`);
      assert.ok(found.includes("第1条:missing_subject"), party);
    });
    ["委託者", "受託者"].forEach((role) => {
      assert.deepEqual(kinds(`第1条 ${role}は、会社に書類を提出する。`), [], role);
    });
  });

  it("asks about every vague deadline word", () => {
    [
      "速やかに",
      "遅滞なく",
      "直ちに",
      "ただちに",
      "早急に",
      "できるだけ早く",
      "なるべく早く",
    ].forEach((word) => {
      const found = kinds(`第1条 社員は${word}上長へ報告する。`);
      assert.ok(found.includes("第1条:vague_deadline"), word);
    });
  });

  it("offers a party only when it stands alone on both sides", () => {
    assert.ok(!actorOptions("別紙甲は上長へ提出する。").includes("甲"));
    assert.ok(!actorOptions("甲府へ出張する。").includes("甲"));
    assert.ok(!actorOptions("乙々の書類を提出する。").includes("乙"));
    assert.ok(actorOptions("甲は乙に通知する。").includes("甲"));
  });

  it("offers contract roles as answers for a missing subject", () => {
    assert.ok(actorOptions("委託者は受託者に委託する。").includes("委託者"));
    assert.ok(actorOptions("委託者は受託者に委託する。").includes("受託者"));
  });
});

describe("detectCandidates on clauses, repeats and every wording", () => {
  it("does not take the subject of a clause describing a thing for the subject of the action", () => {
    assert.ok(
      kinds("第1条 顧客が指定した書類を上長へ提出する。").includes("第1条:missing_subject"),
    );
    assert.ok(kinds("第1条 甲が作成した書類を上長へ提出する。").includes("第1条:missing_subject"));
    assert.deepEqual(kinds("第1条 社員が書類を上長へ提出する。"), []);
    assert.deepEqual(kinds("第1条 社員が上長へ申請書を提出する。"), []);
    assert.deepEqual(kinds("第1条 社員は、出張する場合は上長へ申請する。"), []);
    assert.ok(
      kinds("第1条 顧客が指定している書類を上長へ提出する。").includes("第1条:missing_subject"),
    );
    assert.ok(kinds("第1条 甲が指定した者に報告する。").includes("第1条:missing_subject"));
  });

  it("numbers a list that repeats with the same sentence in one article", () => {
    const text =
      "第1条 国内出張の場合。会社は旅費等を支給する。海外出張の場合。会社は旅費等を支給する。";
    const questions = detectCandidates(splitArticles(text), state.tokenize)
      .filter((candidate) => candidate.kind === "open_list")
      .map((candidate) => candidate.question);
    assert.equal(new Set(questions).size, 2);
    assert.match(questions[1], /「等」には、挙げたもの以外も入りますか？（2か所目）$/);
  });

  it("asks about every vague amount word, and stays quiet after every listed unit", () => {
    ["おおむね", "概ね", "若干", "多少", "相当数"].forEach((word) => {
      assert.ok(
        kinds(`第1条 会社は${word}の費用を負担する。`).includes("第1条:vague_quantity"),
        word,
      );
    });
    [
      "万円",
      "千円",
      "百円",
      "円",
      "ドル",
      "ポイント",
      "日分",
      "時間分",
      "か月分",
      "ヶ月分",
      "個",
      "点",
      "台",
    ].forEach((unit) => {
      const found = kinds(`第1条 会社は3${unit}相当の品を贈る。`);
      assert.ok(!found.includes("第1条:vague_quantity"), unit);
    });
  });
});

describe("detectCandidates on the actor of the final action and repeated questions", () => {
  it("asks whenever anything but plain words stands between a が-marked actor and the action", () => {
    [
      "第1条 顧客が会社の様式で作成した書類を上長へ提出する。",
      "第1条 顧客が多い店舗を調査する。",
      "第1条 甲が担当の案件を記録する。",
      "第1条 甲が自ら作成して送った書類を保管する。",
      "第1条 甲が署名し、乙が承認した書類を上長へ提出する。",
      "第1条 社員が会社の指定する書類を上長へ提出する。",
      "第1条 顧客が指定した書類を出張前に上長へ提出する。",
      "第1条 顧客が出張前に指定した書類を上長へ提出する。",
      "第1条 甲が責任者である案件を記録する。",
      "第1条 甲が責任者の案件を記録する。",
      "第1条 甲が提出済みの書類を保管する。",
      "第1条 顧客が必要な書類を上長へ提出する。",
      "第1条 顧客が指定した書類を出張する場合に上長へ提出する。",
      "第1条 顧客が入室した時を記録する。",
      "第1条 顧客が入室した日時を記録する。",
      "第1条 「甲が担当」と記載する。",
      "第1条 顧客が不在と判断する。",
      "第1条 甲が担当と記載する。",
      "第1条 顧客が不在で荷物を持ち帰る。",
      "第1条 顧客が入室した時と場所を記録する。",
      "第1条 甲が選んだ場合分けを記録する。",
    ].forEach((text) => assert.ok(kinds(text).includes("第1条:missing_subject"), text));
    [
      "第1条 甲が死亡した場合は相続人に通知する。",
      "第1条 顧客が死亡した場合は口座を凍結する。",
      "第1条 顧客が不在時は荷物を持ち帰る。",
      "第1条 社員が出張する場合は、上長へ申請する。",
      "第1条 社員が出張した際は上長へ報告する。",
      "第1条 顧客が不在時に荷物を持ち帰る。",
      "第1条 顧客が不在時、荷物を持ち帰る。",
      "第1条 甲が入院中に家族へ通知する。",
    ].forEach((text) => assert.ok(kinds(text).includes("第1条:missing_subject"), text));
    assert.deepEqual(kinds("第1条 顧客が不在時に社員が荷物を持ち帰る。"), []);
    [
      "社員が事前に上長へ申請する。",
      "社員が、必ず総務部へ申請する。",
      "社員が本社から支店まで書類を届ける。",
      "社員が本社より書類を送る。",
    ].forEach((text) => assert.ok(!kinds(`第1条 ${text}`).includes("第1条:missing_subject"), text));
  });

  it("quotes the sentence when two sentences of one article would ask the same question", () => {
    const text = "第1条 甲が作成した書類を上長へ提出する。乙が承認した書類を会社へ提出する。";
    const questions = detectCandidates(splitArticles(text), state.tokenize)
      .filter((candidate) => candidate.kind === "missing_subject")
      .map((candidate) => candidate.question);
    assert.deepEqual(questions, [
      "「甲が作成した書類を上長へ提出する。」で、「提出する」のは誰ですか？",
      "「乙が承認した書類を会社へ提出する。」で、「提出する」のは誰ですか？",
    ]);
  });
});

describe("detectCandidates on the shape between an actor and the action", () => {
  it("reads the shape by part of speech: time words, bare nouns, にする and quotations ask", () => {
    const subjectQuestion = (text: string): string | undefined =>
      detectCandidates(splitArticles(`第1条 ${text}`), state.tokenize).find(
        (candidate) => candidate.kind === "missing_subject",
      )?.question;
    const asked: [string, string][] = [
      ["顧客が到着次第、受付を開始する。", "「開始する」のは誰ですか？"],
      ["甲が死亡直後に口座を凍結する。", "「凍結する」のは誰ですか？"],
      ["甲が死亡後、口座を凍結する。", "「凍結する」のは誰ですか？"],
      ["甲が死亡以降、口座を凍結する。", "「凍結する」のは誰ですか？"],
      ["顧客が不在、荷物を持ち帰る。", "「持ち帰る」のは誰ですか？"],
      ["甲が作成した文書を無効にする。", "「作成する」のは誰ですか？"],
      ["顧客が指定した口座を振込先とする。", "「指定する」のは誰ですか？"],
      ["社員が作成した文書を無効にする。", "「作成する」のは誰ですか？"],
      ["社員が休暇中に代理人へ通知する。", "「通知する」のは誰ですか？"],
      ["事故を報告することを義務とする。", "「報告する」のは誰ですか？"],
      ["無断で欠勤した場合は減給とする。", "「欠勤する」のは誰ですか？"],
      ["「甲は契約を解除する」と記載する。", "「記載する」のは誰ですか？"],
      ["「顧客は無料」と表示する。", "「表示する」のは誰ですか？"],
      ["甲が作成した文書は無効だ。", "「作成する」のは誰ですか？"],
      ["社員が作成した文書は無効だ。", "「作成する」のは誰ですか？"],
      ["社員が担当の案件を記録する。", "「記録する」のは誰ですか？"],
      ["社員が到着次第、受付を開始する。", "「開始する」のは誰ですか？"],
      ["社員が死亡直後に口座を凍結する。", "「凍結する」のは誰ですか？"],
      ["社員が死亡後、口座を凍結する。", "「凍結する」のは誰ですか？"],
      ["社員が死亡以降、口座を凍結する。", "「凍結する」のは誰ですか？"],
      ["社員が不在、荷物を持ち帰る。", "「持ち帰る」のは誰ですか？"],
      ["社員がすぐに荷物を持ち帰る。", "「持ち帰る」のは誰ですか？"],
      ["社員が総務部の書類を持ち帰る。", "「持ち帰る」のは誰ですか？"],
      ["社員が二人の荷物を持ち帰る。", "「持ち帰る」のは誰ですか？"],
      ["社員が指定した口座を振込先とする。", "「指定する」のは誰ですか？"],
    ];
    asked.forEach(([text, question]) => assert.equal(subjectQuestion(text), question, text));
    [
      "顧客が到着次第、社員が受付を開始する。",
      "社員が文書を無効にする。",
      "社員が口座を振込先とする。",
      "社員は「顧客は無料」と表示する。",
      "社員が上長へ申請書を提出しなければならない。",
      "社員が旅費を精算してください。",
      "会社が社員に旅費を支給する。",
      "社員が報告することとする。",
    ].forEach((text) => assert.equal(subjectQuestion(text), undefined, text));
  });
});

describe("detectCandidates on party words, wrapped actions and quotations", () => {
  const questionsOf = (text: string): string[] =>
    detectCandidates(splitArticles(`第1条 ${text}`), state.tokenize)
      .filter((candidate) => candidate.kind.startsWith("missing"))
      .map((candidate) => candidate.question);

  it("asks about the real action and the actor around an event or a described party", () => {
    const asked: [string, string][] = [
      ["社員は事故を報告する方針とする。", "誰に「報告する」のですか？"],
      ["社員は事故の発生を報告する手順とする。", "誰に「報告する」のですか？"],
      ["社員は毎月、申請書を提出する決まりとする。", "誰に「提出する」のですか？"],
      ["顧客が来店直前に店内を清掃する。", "「清掃する」のは誰ですか？"],
      ["顧客が到着寸前に受付を開始する。", "「開始する」のは誰ですか？"],
      ["死亡した顧客は名簿から削除する。", "「削除する」のは誰ですか？"],
      ["顧客は不在のため、荷物を持ち帰る。", "「持ち帰る」のは誰ですか？"],
      ["「利用は自由。甲は無料」と表示する。", "「表示する」のは誰ですか？"],
      ['"甲は無料"と表示する。', "「表示する」のは誰ですか？"],
      ['"社員は無料"と表示する。', "「表示する」のは誰ですか？"],
      ["「利用は自由。社員は無料」と表示する。", "「表示する」のは誰ですか？"],
      ["『利用は自由。社員は無料』と表示する。", "「表示する」のは誰ですか？"],
      ["＂利用は自由。社員は無料＂と表示する。", "「表示する」のは誰ですか？"],
      ["社員は事故を報告することを義務とする。", "誰に「報告する」のですか？"],
      ["社員は苦情に対して処理結果を報告する。", "誰に「報告する」のですか？"],
      ["社員が来店直前まで店内を清掃する。", "「清掃する」のは誰ですか？"],
      ["社員が来店直前から店内を清掃する。", "「清掃する」のは誰ですか？"],
    ];
    asked.forEach(([text, question]) => assert.deepEqual(questionsOf(text), [question], text));
  });

  it("stays quiet when the actor and the recipient are written", () => {
    [
      "社員は上長に事故を報告する方針とする。",
      "顧客が来店直前に社員が店内を清掃する。",
      "社員は不在のため、荷物を持ち帰る。",
      "社員は「顧客は無料」と表示する。",
      "社員が上長に業務の結果を報告する。",
      "社員が営業報告に署名する。",
      "社員が退職手続きに署名する。",
      "本人は荷物を持ち帰る。",
      "社員が東京へ荷物を持ち帰る。",
      "社員がそれを持ち帰る。",
      "社員が書類を三通作成する。",
      "「社外秘」。社員は上長へ報告する。",
      "「利用は自由。」社員は上長へ報告する。",
    ].forEach((text) => assert.deepEqual(questionsOf(text), [], text));
    ["甲は乙に通知する。", "顧客が上長に業務の結果を報告する。"].forEach((text) =>
      assert.ok(questionsOf(text)[0]?.endsWith("のは誰ですか？"), text),
    );
  });
});

describe("detectCandidates offers the choices in a fixed order", () => {
  it("puts writing the detail first and leaving it open second", () => {
    const optionsOf = (text: string, kind: string): string[] =>
      detectCandidates(splitArticles(text), state.tokenize).find((c) => c.kind === kind)?.options ??
      [];
    assert.deepEqual(optionsOf("第1条 社員は速やかに上長へ報告する。", "vague_deadline"), [
      "期限を書き足す（例: 3営業日以内）",
      "期限は決めない（目安でよい）",
    ]);
    assert.deepEqual(optionsOf("第1条 会社は旅費をおおむね支給する。", "vague_quantity"), [
      "数を書き足す",
      "数は決めない（目安でよい）",
    ]);
    assert.deepEqual(optionsOf("第1条 社員は旅費等を精算する。", "open_list"), [
      "挙げたものだけ",
      "挙げたもの以外も入る（何が入るかを書き足す）",
    ]);
  });
});

describe("actorOptions", () => {
  it("offers every listed party as an answer when the text names it", () => {
    ["顧客", "お客様", "買主", "売主", "貸主", "借主", "委託者", "受託者"].forEach((party) => {
      assert.ok(actorOptions(`${party}は書類を送る。`).includes(party), party);
    });
    assert.ok(actorOptions("丙は書類を送る。").includes("丙"));
    assert.ok(actorOptions("当社は書類を送る。").includes("当社"));
    assert.ok(actorOptions("甲は乙に払う。").includes("乙"));
  });

  it("offers a contract party only when it stands alone", () => {
    assert.ok(actorOptions("甲は乙に払う。").includes("甲"));
    assert.ok(!actorOptions("甲府支店で申請する。").includes("甲"));
  });

  it("offers the actors named in the text, two to four of them", () => {
    assert.deepEqual(actorOptions("社員は上長へ申請する。"), ["社員", "上長"]);
    assert.deepEqual(actorOptions("出張する。"), ["会社", "本人"]);
    assert.deepEqual(actorOptions("社員"), ["社員", "会社"]);
    assert.equal(actorOptions("社員 従業員 職員 上長 所属長 会社").length, 4);
  });
});

describe("lastAction", () => {
  it("spans the whole wrapped action, from its noun to する", () => {
    const span = (text: string) => {
      const tokens = state.tokenize(text);
      const action = lastAction(tokens);
      return (
        action &&
        tokens
          .slice(action.start, action.end + 1)
          .map((token) => token.surface)
          .join("")
      );
    };
    assert.equal(span("社員が文書を無効にする。"), "無効にする");
    assert.equal(span("社員が口座を振込先とする。"), "振込先とする");
    assert.equal(span("社員が申請する。"), "申請する");
    assert.equal(span("社員が荷物を持ち帰る。"), "持ち帰る");
    assert.equal(span("社員は上長に事故を報告する方針とする。"), "報告する");
    assert.equal(span("社員が指定した口座とする。"), "指定し");
  });
});

describe("open lists after a verb", () => {
  it("asks about each など that follows a verb, as its own question", () => {
    const text = "第1条 社員が書類を提出するなどし、上長が確認するなどして対応する。";
    const questions = candidatesToQuestions(detectCandidates(splitArticles(text), state.tokenize))
      .filter((question) => question.kind === "open_list")
      .map((question) => question.question);
    assert.equal(questions.length, 2);
    assert.ok(questions.every((question) => question.includes("「など」")));
    assert.ok(questions[0].endsWith("（1か所目）") && questions[1].endsWith("（2か所目）"));
  });
});

describe("quotations over several sentences, and padded answer choices", () => {
  it("keeps a quotation open through every sentence until it closes", () => {
    const text = "第1条 「利用は自由。顧客は無料。社員は対象外」と表示する。";
    const asked = detectCandidates(splitArticles(text), state.tokenize)
      .filter((candidate) => candidate.kind === "missing_subject")
      .map((candidate) => candidate.excerpt);
    assert.deepEqual(asked, ["社員は対象外」と表示する。"]);
  });

  it("pads the choices without repeating a word already found", () => {
    assert.deepEqual(actorOptions("会社は申請する。"), ["会社", "本人"]);
  });
});

describe("numbered lines whose mark changes the first word", () => {
  it("asks who acts, as when the line was read with its mark in front", () => {
    ["①来るようにする。", "①\u3000来るようにする。", "1.来る場合は入館証が必要です。"].forEach(
      (line) => {
        const questions = detectCandidates(splitArticles(line), state.tokenize).map(
          (c) => c.question,
        );
        assert.deepEqual(questions, ["「来る」のは誰ですか？"], line);
      },
    );
    const spaced = detectCandidates(splitArticles("① 行ってください。"), state.tokenize);
    assert.ok(spaced.some((candidate) => candidate.question === "「行う」のは誰ですか？"));
    const twoReadings = detectCandidates(splitArticles("（10）行ってください。"), state.tokenize);
    assert.deepEqual(
      twoReadings.map((candidate) => candidate.question),
      ["「行く」のは誰ですか？", "「行う」のは誰ですか？"],
    );
    const thinSpace = detectCandidates(
      splitArticles("１．\u2009来る場合は入館証が必要です。"),
      state.tokenize,
    );
    assert.ok(thinSpace.some((candidate) => candidate.question === "「来る」のは誰ですか？"));
    const twoSentences = detectCandidates(
      splitArticles("①来るようにする。報告する。"),
      state.tokenize,
    );
    assert.deepEqual(
      twoSentences.map((candidate) => [candidate.excerpt, candidate.question]),
      [
        ["来るようにする。", "「来る」のは誰ですか？"],
        ["報告する。", "「報告する」のは誰ですか？"],
        ["報告する。", "誰に「報告する」のですか？"],
      ],
    );
    ["①日前に報告する。", "①別に報告する。"].forEach((line) => {
      const asked = detectCandidates(splitArticles(line), state.tokenize).map((c) => c.question);
      assert.ok(asked.includes("誰に「報告する」のですか？"), line);
    });
    const both = detectCandidates(splitArticles("①申請する。"), state.tokenize);
    assert.deepEqual(
      both.map((candidate) => candidate.kind),
      ["missing_subject", "missing_recipient"],
    );
  });
});
