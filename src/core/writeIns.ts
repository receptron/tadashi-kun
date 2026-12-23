import type { Answer } from "./state.js";

// The answers that chose to add something to the text (期限を書き足す, 例外を条文に書き足す, …):
// nothing fills them in later, so the reader gets them back as a list of edits to make.
// Only a 書き足す that ends the answer or its sentence, or is followed by a bracketed note, counts:
// the shape of every option tadashi-kun writes itself (期限を書き足す（例: …）). Anything going on after it
// (書き足す必要はない, 書き足す、という対応は不要, 書き足すしかない) is left out on purpose: whether it
// says yes or no cannot be told from the words, and a wrong entry tells someone to make an edit.
const CHOSE_TO_WRITE = /書き足(?:す|します)(?=$|[。（(）)])/;

const choseToWrite = (answer: string): boolean => CHOSE_TO_WRITE.test(answer);

export const WRITE_INS_HEADING =
  "条文に書き足すと答えたところ（書き足してから、もう一度 check してください）:";

export const writeInLines = (answers: readonly Answer[]): string[] => {
  const writeIns = answers.filter((answer) => choseToWrite(answer.answer));
  if (writeIns.length === 0) return [];
  return [
    "",
    WRITE_INS_HEADING,
    ...writeIns.map(
      (answer) => `  - [${answer.articles.join("・")}] ${answer.question} → ${answer.answer}`,
    ),
  ];
};
