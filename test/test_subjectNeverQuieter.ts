import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { splitArticles } from "../src/core/articles.js";
import { detectCandidates, mainVerb, type Token, type Tokenize } from "../src/core/detect.js";
import { createTokenizer } from "../src/node/tokenizer.js";

// The detector before this change stayed quiet about who acts only when an actor word stood right
// before は or が. Every later rule may ask more, never less; this is that rule written out.
const REGULATION_ACTORS = ["社員", "従業員", "職員", "上長", "所属長", "会社", "本人", "申請者"];
const ACTOR_END = /(者|長|部|課|員|社)$/;
const NON_ACTIONS = new Set(["要する", "ある", "なる", "いる", "できる", "おる"]);

const isActorWord = (token: Token | undefined): boolean =>
  token?.pos === "名詞" &&
  (REGULATION_ACTORS.includes(token.surface) || ACTOR_END.test(token.surface));

const mayStayQuiet = (tokens: Token[]): boolean => {
  const verb = mainVerb(tokens);
  if (verb === null || NON_ACTIONS.has(verb)) return true;
  return tokens.some(
    (token, at) =>
      token.pos === "助詞" && ["は", "が"].includes(token.surface) && isActorWord(tokens[at - 1]),
  );
};

const ACTORS = ["社員", "甲", "顧客", "会社", "担当者", "お客様"];
const MARKS = ["は", "が", "が、"];
const MIDDLES = [
  "",
  "上長へ",
  "死亡した場合は",
  "不在の間に",
  "到着次第、",
  "来店直前まで",
  "業務の結果を",
  "「顧客は無料」と",
  "作成した文書を",
  "名簿から",
];
const ENDS = ["申請する。", "提出しなければならない。", "持ち帰る。", "無効にする。", "表示する。"];

const sentences = ACTORS.flatMap((actor) =>
  MARKS.flatMap((mark) =>
    MIDDLES.flatMap((middle) => ENDS.map((end) => `${actor}${mark}${middle}${end}`)),
  ),
);

describe("the question about who acts", () => {
  const state: { tokenize: Tokenize } = { tokenize: () => [] };
  before(async () => {
    state.tokenize = await createTokenizer();
  });

  it("is asked wherever an actor word right before は or が did not already answer it", () => {
    const silent = sentences.filter((sentence) => {
      const found = detectCandidates(splitArticles(`第1条 ${sentence}`), state.tokenize);
      return !found.some((candidate) => candidate.kind === "missing_subject");
    });
    const unexplained = silent.filter((sentence) => !mayStayQuiet(state.tokenize(sentence)));
    assert.deepEqual(unexplained, []);
    assert.ok(silent.length > 0 && silent.length < sentences.length);
  });
});
