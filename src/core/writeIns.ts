import type { Answer } from "./state.js";

// The answers that chose to add something to the text (期限を書き足す, 例外を条文に書き足す, …):
// nothing fills them in later, so the reader gets them back as a list of edits to make.
// An answer counts only when it ends with 書き足す (or 書き足します), at most one bracketed note and 。:
// the shape of every option tadashi-kun writes itself (期限を書き足す（例: …）, …（何が入るかを書き足す）).
// Anything after it (書き足す必要はない, （期限を書き足す）は不要です, 書き足すしかない) is left out on
// purpose: whether it says yes or no cannot be told from the words, and a wrong entry asks for an edit.
const CHOSE_TO_WRITE = /書き足(?:す|します)(?:[（(][^（）()]*[）)]|[）)])?。?$/;

const choseToWrite = (answer: string): boolean => CHOSE_TO_WRITE.test(answer.trim());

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
