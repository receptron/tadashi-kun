import type { Answer } from "./state.js";

// The answers that chose to add something to the text (期限を書き足す, 例外を条文に書き足す, …):
// nothing fills them in later, so the reader gets them back as a list of edits to make.
// A negation later in the same clause (書き足す必要はない, 書き足すつもりはない) turns it down.
const CHOSE_TO_WRITE = /書き足す/;
const TURNED_DOWN = /書き足す[^、。）)]*?(?:ない|ません|不要)/;

const choseToWrite = (answer: string): boolean =>
  CHOSE_TO_WRITE.test(answer) && !TURNED_DOWN.test(answer);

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
