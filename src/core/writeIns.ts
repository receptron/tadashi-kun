import type { Answer } from "./state.js";

// The answers that chose to add something to the text (期限を書き足す, 例外を条文に書き足す, …):
// nothing fills them in later, so the reader gets them back as a list of edits to make.
// The options tadashi-kun offers that choose to add text. Only an answer that is one of them is
// listed: free text (期限を書き足す必要はない, 却下した案：期限を書き足す) cannot be told yes or no
// from its words, and a wrong entry asks someone to make an edit they turned down.
export const ADD_PERMISSION_CONDITION = "してよい条件を書き足す";
export const ADD_CONDITION = "条件を書き足す";
export const ADD_EXCEPTION = "例外を条文に書き足す";
export const ADD_DEADLINE = "期限を書き足す（例: 3営業日以内）";
export const ADD_NUMBER = "数を書き足す";
export const ADD_MEMBERS = "挙げたもの以外も入る（何が入るかを書き足す）";
export const ADD_DIFFERENCE = "いいえ、指すものか使う範囲が違う（どう違うかを書き足す）";

export const WRITE_IN_OPTIONS: ReadonlySet<string> = new Set([
  ADD_PERMISSION_CONDITION,
  ADD_CONDITION,
  ADD_EXCEPTION,
  ADD_DEADLINE,
  ADD_NUMBER,
  ADD_MEMBERS,
  ADD_DIFFERENCE,
]);

const choseToWrite = (answer: string): boolean => WRITE_IN_OPTIONS.has(answer.trim());

const placeOf = (answer: Answer): string =>
  answer.articles.length === 0 ? "文章全体" : answer.articles.join("・");

export const WRITE_INS_HEADING =
  "条文に書き足すと答えたところ（書き足してから、もう一度 check してください）:";

export const writeInLines = (answers: readonly Answer[]): string[] => {
  const writeIns = answers.filter((answer) => choseToWrite(answer.answer));
  if (writeIns.length === 0) return [];
  return [
    "",
    WRITE_INS_HEADING,
    ...writeIns.map((answer) => `  - [${placeOf(answer)}] ${answer.question} → ${answer.answer}`),
  ];
};
