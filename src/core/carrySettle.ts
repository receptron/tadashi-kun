import type { RedoLines } from "./carrySpread.js";

// What one check of a saved answer or rule read: old lines, and articles it read as a whole.
export type Reads = { lines: number[]; articles: string[] };

// For each old line, the saved items that read it, alone or as part of an article.
type Watch = {
  byLine: Map<number, Set<number>>;
  byArticle: Map<string, Set<number>>;
  articlesByLine: Map<number, Set<string>>;
};

const emptyWatch = (): Watch => ({
  byLine: new Map(),
  byArticle: new Map(),
  articlesByLine: new Map(),
});

const addTo = <K, V>(groups: Map<K, Set<V>>, key: K, value: V): void => {
  const group = groups.get(key);
  if (group === undefined) groups.set(key, new Set([value]));
  else group.add(value);
};

// An article's lines are listed once, however many items read it, so the table stays linear.
const watchReads = (
  watch: Watch,
  item: number,
  reads: Reads,
  articleLines: (article: string) => readonly number[],
): void => {
  reads.lines.forEach((line) => addTo(watch.byLine, line, item));
  reads.articles.forEach((article) => {
    if (!watch.byArticle.has(article))
      articleLines(article).forEach((line) => addTo(watch.articlesByLine, line, article));
    addTo(watch.byArticle, article, item);
  });
};

// The items that read any of these old lines.
const watchersOf = (watch: Watch, oldLines: readonly number[]): number[] => {
  const items = new Set<number>();
  oldLines.forEach((line) => {
    watch.byLine.get(line)?.forEach((item) => items.add(item));
    watch.articlesByLine
      .get(line)
      ?.forEach((article) => watch.byArticle.get(article)?.forEach((item) => items.add(item)));
  });
  return [...items];
};

// Checks one saved answer or rule against the lines read again so far: what it read if it stays,
// or null once it is dropped (and has sent its own lines to be read again).
export type Check = () => Reads | null;

export type Settling = {
  checks: readonly Check[];
  redo: RedoLines;
  newToOld: ReadonlyMap<number, number>;
  spread: () => void;
  articleLines: (article: string) => readonly number[];
};

const freshRedo = (redo: RedoLines, cursor: { seen: number }): number[] => {
  const fresh = redo.since(cursor.seen);
  cursor.seen = redo.size;
  return fresh;
};

// Dropping one thing can make another line be read again, so this repeats until nothing more moves.
// A check only ever drops more as the redo set grows, so after one full pass only the checks that
// read a line read again since need running, and they reach the same fixed point as full passes.
export const settleChecks = (settling: Settling): boolean[] => {
  const watch = emptyWatch();
  settling.spread();
  const cursor = { seen: settling.redo.size };
  const stays = settling.checks.map((check, item) => {
    const reads = check();
    if (reads !== null) watchReads(watch, item, reads, settling.articleLines);
    return reads !== null;
  });
  let fresh = freshRedo(settling.redo, cursor);
  while (fresh.length > 0) {
    const olds = fresh.flatMap((line) => settling.newToOld.get(line) ?? []);
    watchersOf(watch, olds).forEach((item) => {
      if (stays[item] === true) stays[item] = settling.checks[item]?.() !== null;
    });
    settling.spread();
    fresh = freshRedo(settling.redo, cursor);
  }
  return stays;
};
