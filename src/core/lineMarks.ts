import type { Article } from "./articles.js";
import { shortDigest } from "./sourceChange.js";
import type { LineMark } from "./state.js";

// Any word that can define, name or scope a term marks its whole sentence. The list is broad on
// purpose: some safe edits are refused rather than one definition missed.
const DEFINING_WORD = /とは|いう|いいます|以下|同じ|定義|称する|指す/;
const OPENING = /[（(「『【［[〔｛{〈《]/g;
const CLOSING = /[）)」』】］\]〕｝}〉》]/g;

export const isDefinition = (text: string): boolean => DEFINING_WORD.test(text);

const countOf = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

// A sentence ends only on a line ending in 。 with every bracket opened so far closed again;
// a 。 inside brackets, or one followed by a closing bracket, does not end it.
const continuesFlags = (articles: readonly Article[]): boolean[] => {
  const flags: boolean[] = [];
  articles.reduce((depth, article) => {
    const text = article.text.trim();
    const after = Math.max(0, depth + countOf(text, OPENING) - countOf(text, CLOSING));
    flags.push(after > 0 || !text.endsWith("。"));
    return after;
  }, 0);
  return flags;
};

const sentenceRuns = (continues: readonly boolean[]): number[][] =>
  continues.reduce<number[][]>((runs, _, index) => {
    const last = runs[runs.length - 1];
    if (index > 0 && continues[index - 1] === true && last !== undefined) last.push(index);
    else runs.push([index]);
    return runs;
  }, []);

// A defining word can be split over a line break, so it is looked for in the joined sentence.
const definingFlags = (articles: readonly Article[], continues: readonly boolean[]): boolean[] => {
  const flags = articles.map(() => false);
  sentenceRuns(continues).forEach((run) => {
    const joined = run.map((index) => articles[index]?.text.trim() ?? "").join("");
    if (isDefinition(joined)) run.forEach((index) => (flags[index] = true));
  });
  return flags;
};

export const lineDigest = (text: string): string => shortDigest(text.trim());

const DEFINES: Pick<LineMark, "defines"> = { defines: true };
const CONTINUES: Pick<LineMark, "continues"> = { continues: true };

export const lineMarks = (articles: readonly Article[]): LineMark[] => {
  const continues = continuesFlags(articles);
  const defines = definingFlags(articles, continues);
  return articles.map((article, index) => ({
    label: article.label,
    digest: lineDigest(article.text),
    ...(defines[index] === true ? DEFINES : {}),
    ...(continues[index] === true ? CONTINUES : {}),
  }));
};
