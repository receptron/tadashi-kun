import assert from "node:assert/strict";
import { before, describe, it } from "node:test";
import { splitArticles, splitSentences } from "../src/core/articles.js";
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

const RECIPIENT_STEMS = ["申請", "提出", "報告", "届出", "届け出", "連絡", "相談", "通知"];
const TIME_WORDS = ["事前", "事後", "前", "後", "当日", "速やか", "直ち", "期限", "同時"];

const mayOmitRecipient = (tokens: Token[]): boolean => {
  const verb = mainVerb(tokens);
  if (verb === null || !RECIPIENT_STEMS.includes(verb.replace(/する$/, ""))) return true;
  return tokens.some(
    (token, at) =>
      token.pos === "助詞" &&
      ["に", "へ"].includes(token.surface) &&
      !TIME_WORDS.includes(tokens[at - 1]?.surface ?? ""),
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
const ENDS = [
  "申請する。",
  "提出しなければならない。",
  "持ち帰る。",
  "無効にする。",
  "表示する。",
  "報告することを義務とする。",
  "減給とする。",
];
const OPENERS = ["", "「", "『", '"', '14"の端末を使う。'];

const sentences = ACTORS.flatMap((actor) =>
  MARKS.flatMap((mark) =>
    MIDDLES.flatMap((middle) => ENDS.map((end) => `${actor}${mark}${middle}${end}`)),
  ),
);

const articleOf = (opener: string, sentence: string): string =>
  `${opener}${sentence}故障時は報告する。`;

type Found = { kind: string; excerpt: string; question: string };

// The question has to name the same action as before, not just exist.
const asked = (found: Found[], kind: string, sentence: string, about: string) =>
  found.some(
    (candidate) =>
      candidate.kind === kind &&
      candidate.excerpt === sentence &&
      candidate.question.includes(about),
  );

// A numbered line used to be read with its mark in front, which can change the first word: ①来る
// is a verb, 来る alone is not.
const ITEM_MARKS = ["①", "1.", "１．", "1)", "（10）"];
// Every space a line may use between the number and the text, since each can change the reading.
const ITEM_SEPARATORS = ["", " ", "\u3000", "\t", "\u2003", "\u2009", "  "];
const ITEM_STARTS = ["来る", "去る", "社員は", "顧客が", "書類を", ""];
const ITEM_ENDS = [
  "ようにする。",
  "場合は入館証が必要です。",
  "申請する。",
  "持ち帰る。",
  "する。",
  "行ってください。",
];
const itemLines = ITEM_MARKS.flatMap((mark) =>
  ITEM_SEPARATORS.flatMap((separator) =>
    ITEM_STARTS.flatMap((start) =>
      ITEM_ENDS.flatMap((end) =>
        // A second sentence that names its actor must not stand in for the first one's.
        ["", "社員は上長へ報告する。"].map((next) => `${mark}${separator}${start}${end}${next}`),
      ),
    ),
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

  it("is asked for each sentence, and so is the recipient, even after an open quotation", () => {
    const missed = OPENERS.flatMap((opener) =>
      sentences.flatMap((sentence) => {
        const text = articleOf(opener, sentence);
        const found = detectCandidates(splitArticles(`第1条 ${text}`), state.tokenize);
        return splitSentences(text).flatMap((part) => {
          const tokens = state.tokenize(part);
          const verb = `「${mainVerb(tokens) ?? ""}」`;
          const subject = mayStayQuiet(tokens) || asked(found, "missing_subject", part, verb);
          const recipient =
            mayOmitRecipient(tokens) || asked(found, "missing_recipient", part, verb);
          return subject && recipient ? [] : [`${text} / ${part}`];
        });
      }),
    );
    assert.deepEqual(missed, []);
  });

  it("is asked for a numbered line wherever the line, with or without its mark, would ask", () => {
    const missed = itemLines.flatMap((line) => {
      const found = detectCandidates(splitArticles(line), state.tokenize);
      const bare = splitArticles(line)[0]?.text ?? "";
      return [line, bare].filter((reading) => {
        const tokens = state.tokenize(splitSentences(reading)[0] ?? "");
        const verb = `「${mainVerb(tokens) ?? ""}」`;
        const has = (kind: string) =>
          found.some((candidate) => candidate.kind === kind && candidate.question.includes(verb));
        const subject = mayStayQuiet(tokens) || has("missing_subject");
        const recipient = mayOmitRecipient(tokens) || has("missing_recipient");
        return !(subject && recipient);
      });
    });
    assert.deepEqual(missed, []);
  });
});
