import type { Answer } from "./state.js";

// The answers that chose to add something to the text (期限を書き足す, 例外を条文に書き足す, …):
// nothing fills them in later, so the reader gets them back as a list of edits to make.
// The options tadashi-kun offers that add text and carry a bracketed note.
export const ADD_DEADLINE = "期限を書き足す（例: 3営業日以内）";
export const ADD_MEMBERS = "挙げたもの以外も入る（何が入るかを書き足す）";
export const ADD_DIFFERENCE = "いいえ、指すものか使う範囲が違う（どう違うかを書き足す）";
const BRACKETED_WRITE_INS = new Set([ADD_DEADLINE, ADD_MEMBERS, ADD_DIFFERENCE]);

// Otherwise only an answer that ends with 書き足す or 書き足します (and 。) counts. Anything after
// it, a bracketed note included (書き足す必要はない, 書き足す（この案は却下）), is left out on
// purpose: whether it says yes or no cannot be told from the words, and a wrong entry asks for an edit.
const ENDS_WITH_WRITE_IN = /書き足(?:す|します)。?$/;

const choseToWrite = (answer: string): boolean => {
  const trimmed = answer.trim();
  return BRACKETED_WRITE_INS.has(trimmed) || ENDS_WITH_WRITE_IN.test(trimmed);
};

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
