import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { buildFormalizePrompt, buildRefinePrompt } from "../src/core/prompts.js";
import { questionSchema } from "../src/core/state.js";

const contract = splitArticles("第1条 甲は乙に業務を委託する。\n第2条 乙は速やかに甲に報告する。");

describe("buildRefinePrompt", () => {
  it("guesses the kind when the caller does not give one, and tells the model what to look at", () => {
    const prompt = buildRefinePrompt(contract, []);
    assert.match(prompt.user, /## 文章の種類\n契約書（特に見るところ: どちらの当事者の義務か/);
    assert.match(buildRefinePrompt(contract, [], "procedure").user, /## 文章の種類\n手順書/);
  });

  it("asks for exact labels and for terms that name one thing two ways", () => {
    const { system } = buildRefinePrompt(contract, []);
    assert.match(system, /行頭にある番号をそのまま/);
    assert.match(system, /違う言葉で呼んで/);
    assert.match(system, /選択肢の一つ目は、書いてあるとおりに読む答え/);
    assert.match(system, /書いていない優先・例外・条件を足さない/);
    assert.match(system, /そう読むと条文どうしがぶつかるなら、ぶつかると読む答え/);
    assert.match(system, /答えを聞かずに進めるときは一つ目を選ぶ/);
    assert.match(system, /文脈から最も自然な読みを一つ目にし、何を仮定したかを候補に書いて/);
    assert.match(system, /許可は許可のまま読んでください/);
  });

  it("does not ask whether rules clash only because a duty and a permission overlap", () => {
    const { system } = buildRefinePrompt(contract, []);
    assert.match(
      system,
      /義務や禁止と許可（「〜してもよい」「〜しなくてよい」）が同じ場合に重なることだけを理由に、規則どうしがぶつかるかを質問しないでください/,
    );
    assert.match(system, /許可は規則どうしのぶつかりにはならず/);
    assert.match(
      system,
      /許可がほかの決まりの例外かどうかなど、読み方が実際に分かれるときは質問してかまいません/,
    );
    assert.match(
      system,
      /一つ目の答えでは、明記されていない例外を足さず、義務や禁止と許可をそれぞれ書いてあるとおりに残してください。/,
    );
  });

  it("looks for connectors itself, and asks about them and defined terms only when the logic changes", () => {
    const { system } = buildRefinePrompt(contract, []);
    assert.match(system, /「若しくは」が混ざる箇所は候補に出ないので、条文から自分で探して/);
    assert.match(system, /区切り方で条件の組み合わせ（全部か、少なくとも一つか）/);
    assert.match(system, /区切り方を変えても論理が同じなら質問にしない/);
    assert.match(
      system,
      /定義した言葉の候補は、決めた範囲の条文（同じ条文も含む）で、同じ言葉や似た言葉が同じものを指すかどうかで論理が変わるときだけ/,
    );
  });

  it("tells the model in the schema which option comes first", () => {
    const options = questionSchema.shape.options.description ?? "";
    assert.match(options, /文面から読みが決まる場合、一つ目は書いてあるとおりに読む答え/);
  });
});

describe("article lines in both prompts", () => {
  it("lists each article with the exact label a rule must copy", () => {
    const articles = splitArticles("手順\n1. 申請する。\n第2条 承認する。");
    const lines = "## 条文\n1行目 手順\n1.（2行目） 申請する。\n第2条 承認する。";
    assert.ok(buildRefinePrompt(articles, []).user.includes(lines));
    assert.ok(buildFormalizePrompt(articles, []).user.includes(lines));
  });
});

describe("buildFormalizePrompt", () => {
  it("tells the model the kind, the exact labels, what to leave out and what is still open", () => {
    const prompt = buildFormalizePrompt(contract, []);
    assert.match(prompt.user, /## 文章の種類\n契約書/);
    assert.match(prompt.system, /一字も変えずに/);
    assert.match(prompt.system, /決まりを述べていない条文は式にせず/);
    assert.match(prompt.system, /その決まりは条件を外して式にせず/);
    assert.match(prompt.system, /選んだ向き（例:「挙げたもの以外も入る」）は守り/);
    assert.match(prompt.system, /中身を推測して足さないでください/);
    assert.match(
      buildRefinePrompt([], []).system,
      /「（2か所目）」「（2つ目の第1条）」や引用した文が付いているときは、どこの話かが分かるよう、それを質問に残してください/,
    );
    assert.match(
      prompt.system,
      /式にしなかった部分は、どれも limitations に、条文の一覧の行頭の番号と、式にしなかった理由/,
    );
    assert.match(
      prompt.system,
      /単独で求められている決まりのうち、式にできるものは式にし、式にできない部分だけを limitations/,
    );
    assert.match(prompt.system, /選び方の一方が式にできないときは、[^。]*その決まり全体を式にせず/);
    assert.match(prompt.system, /source には番号を除いた条文の文章をそのまま入れます/);
    assert.match(prompt.user, /契約書（特に見るところ: どちらの当事者の義務か/);
  });

  it("names an answer saved against a line by the item label the list uses now", () => {
    const articles = splitArticles("手順\n1. 速やかに申請する。");
    const answer = {
      questionId: "q1",
      articles: ["2行目", "第9条"],
      question: "いつ？",
      answer: "3日",
    };
    const prompt = buildFormalizePrompt(articles, [answer]);
    assert.match(prompt.user, /- \[1\.（2行目）・第9条\] いつ？ → 3日/);
  });
});

describe("buildFormalizePrompt on permissions and the author's answer", () => {
  const { system } = buildFormalizePrompt([], []);

  it("does not turn a permission into a rule because the answer says the articles clash", () => {
    assert.match(
      system,
      /答えが「二つの条文はぶつかっている」「一方では必要、他方では不要」と言うだけなら、それだけで許可を規則に変えないでください/,
    );
    assert.match(
      system,
      /許可が義務や禁止とぶつかるという答えには、許可を limitations に書いたままで合っています/,
    );
  });

  it("keeps every way of saying a negative permission out of the rules", () => {
    assert.match(
      system,
      /「しなくてよい」「する必要はない」「を要しない」が許可を表すときは、「しない」という規則にも、「必要である」のような述語を否定する規則にもせず、limitations に書きます/,
    );
  });

  it("still writes non-performance when the answer settles that nobody does it", () => {
    assert.match(
      system,
      /答えが、その手続きや行いそのものがなく誰もしないとはっきり決めたときは、許可ではないので、その答えどおりに「しない」という規則で式にします/,
    );
    assert.match(system, /書いた人の答えがあれば、答えに合う読み方を必ず選びます/);
    assert.match(system, /明記された例外として、ほかの決まりの義務や禁止を外す許可/);
  });
});
