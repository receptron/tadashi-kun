import type { Article } from "./articles.js";
import { followsGroup, type ArticleSplit, type GroupCheck } from "./readingSplits.js";
import type { Formalization } from "./schema.js";

// One answered split: the group of readings the reader chose there.
export type ChosenSplit = { named: string; split: ArticleSplit; members: readonly number[] };

export type RedoCheck = { differs: string[]; unplaced: string[] };

// Every answered article whose formula read again does not mean what its whole chosen group means,
// and those whose line it cannot be told for.
export const redoCheck = (
  redone: Formalization,
  choices: readonly ChosenSplit[],
  readings: readonly Formalization[],
  articles: readonly Article[],
): RedoCheck => {
  const verdicts = choices.map((choice) => ({
    named: choice.named,
    verdict: followsGroup(readings, articles, choice.split, choice.members, redone),
  }));
  const named = (verdict: GroupCheck): string[] =>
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
