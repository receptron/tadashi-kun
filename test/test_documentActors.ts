import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { actorChoices, detectCandidates, type Tokenize } from "../src/core/detect.js";
import { documentSubjects, listedActorsIn } from "../src/core/documentActors.js";
import { createTokenizer } from "../src/node/tokenizer.js";

const state: { tokenize: Tokenize } = { tokenize: () => [] };

before(async () => {
  state.tokenize = await createTokenizer();
});

const sentencesOf = (text: string) =>
  text
    .split("。")
    .filter((sentence) => sentence !== "")
    .map((sentence) => state.tokenize(`${sentence}。`));

const choicesOf = (text: string) => actorChoices(text, sentencesOf(text));

const listedIn = (text: string, nouns: string[]): string[] =>
  listedActorsIn([state.tokenize(text)], nouns);

const subjectsOf = (text: string): string[] => documentSubjects(sentencesOf(text));

const optionsOf = (text: string, kind: string): string[] =>
  detectCandidates(splitArticles(text), state.tokenize).find((candidate) => candidate.kind === kind)
    ?.options ?? [];

const subjectOptions = (text: string): string[] => optionsOf(text, "missing_subject");

describe("listedActorsIn", () => {
  it("offers the whole word a listed word ends, and never a word it only begins", () => {
    assert.deepEqual(listedIn("正社員は申請する。", ["社員"]), ["正社員"]);
    assert.deepEqual(listedIn("所属上長に提出する。", ["上長"]), ["所属上長"]);
    assert.deepEqual(listedIn("会社員は申請する。", ["会社"]), []);
    assert.deepEqual(listedIn("社員は申請する。", ["社員"]), ["社員"]);
    assert.deepEqual(listedIn("社員、上長", ["上長", "社員"]), ["上長", "社員"]);
  });

  it("reads 等 as a list mark, not as part of the word", () => {
    assert.deepEqual(listedIn("社員等に通知する。", ["社員"]), ["社員"]);
    assert.deepEqual(listedIn("従業員等本人の同意を得る。", ["従業員", "本人"]), [
      "従業員",
      "本人",
    ]);
  });

  it("does not take a long run of nouns for one name", () => {
    const run = "人事部経理課総務課所属上長";
    assert.deepEqual(listedIn(`${run}に提出する。`, ["上長"]), ["総務課所属上長"]);
  });

  it("ends a word at a conjunction, a form of address or 宛", () => {
    assert.deepEqual(listedIn("社員又は職員に通知する。", ["社員", "職員"]), ["社員", "職員"]);
    assert.deepEqual(listedIn("委託者及び受託者に通知する。", ["委託者", "受託者"]), [
      "委託者",
      "受託者",
    ]);
    assert.deepEqual(listedIn("正社員並びに契約社員を対象とする。", ["社員"]), [
      "正社員",
      "契約社員",
    ]);
    assert.deepEqual(listedIn("社員各位", ["社員"]), ["社員"]);
    assert.deepEqual(listedIn("所属上長宛に提出する。", ["上長"]), ["所属上長"]);
  });

  it("finds nothing in empty text or with no words to look for", () => {
    assert.deepEqual(listedIn("", ["社員"]), []);
    assert.deepEqual(listedIn("社員は申請する。", []), []);
  });
});

describe("documentSubjects", () => {
  it("names who the text says acts, most often named first", () => {
    assert.deepEqual(subjectsOf("部長は承認する。利用者は登録する。利用者が支払う。"), [
      "利用者",
      "部長",
    ]);
    assert.deepEqual(subjectsOf("正社員は出張する。"), ["正社員"]);
  });

  it("keeps the first-seen order when two are named equally often", () => {
    assert.deepEqual(subjectsOf("部長は承認する。利用者は登録する。"), ["部長", "利用者"]);
  });

  it("leaves out topics that do not name someone who acts", () => {
    assert.deepEqual(subjectsOf("旅費は支給する。この規程は適用する。"), []);
    assert.deepEqual(subjectsOf(""), []);
  });

  it("leaves out words that only end like a name: 一部, 全部, 延長", () => {
    assert.deepEqual(subjectsOf("費用の一部は負担する。全部は返す。期間の延長は認める。"), []);
    assert.deepEqual(subjectsOf("本部は管理する。経理課は確認する。"), ["本部", "経理課"]);
  });

  it("drops a trailing 等 from the one who acts", () => {
    assert.deepEqual(subjectsOf("社員等は申請する。"), ["社員"]);
  });
});

describe("who is offered as the one who acts", () => {
  it("does not offer 社員 for rules that name only 正社員", () => {
    const options = subjectOptions("第1条 正社員は出張する。\n第2条 出張の前に申請する。");
    assert.deepEqual(options, ["正社員", "会社"]);
  });

  it("offers the people the text names even when no list knows them", () => {
    const options = subjectOptions(
      "第1条 利用者は登録する。\n第2条 部長は承認する。\n第3条 速やかに報告する。",
    );
    assert.ok(options.includes("利用者") && options.includes("部長"), options.join(","));
  });

  it("puts what the text names before the listed words, without repeating one", () => {
    assert.deepEqual(choicesOf("部長は社員を指導する。").subject, ["部長", "社員"]);
    assert.deepEqual(choicesOf("社員は上長へ申請する。").subject, ["社員", "上長"]);
    assert.deepEqual(choicesOf("出張する。").subject, ["会社", "本人"]);
  });

  it("keeps both contract parties however many others the text names", () => {
    const text = [
      "第1条 甲は乙に業務を委託する。",
      "第2条 利用者は登録する。",
      "第3条 部長は承認する。",
      "第4条 教員は確認する。",
      "第5条 管理者は記録する。",
    ].join("\n");
    const options = subjectOptions(`${text}\n第6条 速やかに報告する。`);
    assert.deepEqual(options, ["甲", "乙", "利用者", "部長"]);
  });

  it("does not offer the one who reports as the one reported to", () => {
    const recipients = optionsOf(
      "第1条 利用者は上長の承認を得る。\n第2条 利用者は結果を報告する。",
      "missing_recipient",
    );
    assert.deepEqual(recipients, ["上長", "会社"]);
  });

  it("offers who a notice is addressed to", () => {
    assert.deepEqual(subjectOptions("社員各位\n期限までに申請する。"), ["社員", "会社"]);
  });

  it("offers 生徒 and 教員 from the list wherever they appear", () => {
    assert.deepEqual(choicesOf("生徒に通知する。").recipient, ["生徒", "会社"]);
    assert.deepEqual(choicesOf("教員に提出する。").recipient, ["教員", "会社"]);
  });

  it("offers students named in a notice", () => {
    const options = subjectOptions("学生は履修登録を行う。\n期限までに申請する。");
    assert.ok(options.includes("学生"), options.join(","));
  });
});
