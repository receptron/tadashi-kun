import { articleNumber } from "./lineDependencies.js";
import type { LineMark } from "./state.js";

type Lines = { old: readonly LineMark[]; current: readonly LineMark[] };

const ARTICLE_LABEL = /^第([0-9０-９〇一二三四五六七八九十百千]+)条$/;

const isArticle = (mark: LineMark | undefined): boolean => mark?.label.startsWith("第") === true;

// Each line's place among the lines starting with 第; other lines get -1.
const articleOrdinals = (marks: readonly LineMark[]): number[] =>
  marks.reduce<{ ordinals: number[]; next: number }>(
    ({ ordinals, next }, mark) =>
      isArticle(mark)
        ? { ordinals: [...ordinals, next], next: next + 1 }
        : { ordinals: [...ordinals, -1], next },
    { ordinals: [], next: 0 },
  ).ordinals;

const numberShift = (oldLabel: string, newLabel: string): number | null => {
  const [before, after] = [ARTICLE_LABEL.exec(oldLabel), ARTICLE_LABEL.exec(newLabel)];
  if (before?.[1] === undefined || after?.[1] === undefined) return null;
  return articleNumber(after[1]) - articleNumber(before[1]);
};

type Move = { oldIndex: number; newIndex: number; place: number; sameLabel: boolean };

const movesOf = (lines: Lines, pairs: ReadonlyMap<number, number>): Move[] => {
  const [oldPlaces, newPlaces] = [articleOrdinals(lines.old), articleOrdinals(lines.current)];
  return [...pairs.entries()].map(([oldIndex, newIndex]) => ({
    oldIndex,
    newIndex,
    place: (newPlaces[newIndex] ?? -1) - (oldPlaces[oldIndex] ?? -1),
    sameLabel: lines.old[oldIndex]?.label === lines.current[newIndex]?.label,
  }));
};

// A 第N条 may change its number only as inserting or removing articles before it does: by exactly
// how far it moved among the article lines, and only where no line moved that far keeping its
// number. A number edited in place, however the line is worded, is a changed line.
export const renumberedConsistently = (
  lines: Lines,
  pairs: ReadonlyMap<number, number>,
): Map<number, number> => {
  const moves = movesOf(lines, pairs);
  const kept = new Set(
    moves.filter((move) => move.sameLabel && move.place !== 0).map((move) => move.place),
  );
  const fits = (move: Move): boolean => {
    const [before, after] = [lines.old[move.oldIndex], lines.current[move.newIndex]];
    if (move.sameLabel) return true;
    if (!isArticle(before) && !isArticle(after)) return true;
    const shift = numberShift(before?.label ?? "", after?.label ?? "");
    return shift !== null && shift === move.place && !kept.has(move.place);
  };
  return new Map(moves.filter(fits).map((move) => [move.oldIndex, move.newIndex]));
};
