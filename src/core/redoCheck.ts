import type { Article } from "./articles.js";
import { leftOutReadings, readingSplits, type ArticleSplit } from "./readingSplits.js";
import type { Formalization } from "./schema.js";

// One answered split whose chosen reading the section was read again for.
export type ChosenSplit = { named: string; split: ArticleSplit; chosen: Formalization };

export type RedoCheck = { differs: string[]; unplaced: string[] };

type Verdict = "same" | "differs" | "unplaced";

const samePlace = (left: ArticleSplit, right: ArticleSplit): boolean =>
  left.article === right.article &&
  left.place.kind === right.place.kind &&
  (left.place.kind !== "line" ||
    (right.place.kind === "line" && left.place.index === right.place.index));

// Compared exactly as the readings were: the redo agrees when the two would not split there.
const verdictFor = (
  redone: Formalization,
  choice: ChosenSplit,
  articles: readonly Article[],
): Verdict => {
  const pair = [choice.chosen, redone];
  if (leftOutReadings(pair, articles).some((item) => item.article === choice.split.article))
    return "unplaced";
  return readingSplits(pair, articles).some((split) => samePlace(split, choice.split))
    ? "differs"
    : "same";
};

// The answered articles the formula read again does not follow, and those it cannot be told for.
export const redoCheck = (
  redone: Formalization,
  choices: readonly ChosenSplit[],
  articles: readonly Article[],
): RedoCheck => {
  const verdicts = choices.map((choice) => ({
    named: choice.named,
    verdict: verdictFor(redone, choice, articles),
  }));
  const named = (verdict: Verdict): string[] =>
    verdicts.filter((item) => item.verdict === verdict).map((item) => item.named);
  return { differs: named("differs"), unplaced: named("unplaced") };
};

export const redoCheckLines = ({ differs, unplaced }: RedoCheck): string[] => [
  ...(differs.length === 0
    ? []
    : [
        `読み比べ: 読み直した式は、${differs.join("・")}で選んだ読み方と合いません。読み直した式をよく確かめてください。`,
      ]),
  ...(unplaced.length === 0
    ? []
    : [
        `読み比べ: 読み直した式は、${unplaced.join("・")}のどの行の式か決められないので、選んだ読み方と合っているか確かめられませんでした。読み直した式をよく確かめてください。`,
      ]),
];

export const writtenInLine = (named: readonly string[]): string =>
  `読み比べ: ${named.join("・")}は自分で書いた答えなので、読み直した式と比べていません。`;
