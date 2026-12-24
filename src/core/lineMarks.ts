import type { Article } from "./articles.js";
import { lineReferences } from "./lineDependencies.js";
import { continuesFlags } from "./lineScan.js";
import { shortDigest } from "./sourceChange.js";
import type { LineMark } from "./state.js";

// Any word that can define, name or scope a term marks its whole sentence. The list is broad on
// purpose: some safe edits are refused rather than one definition missed.
const DEFINING_WORD = /とは|いう|いいます|以下|同じ|定義|称する|指す/;
export const isDefinition = (text: string): boolean => DEFINING_WORD.test(text);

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
  const references = lineReferences(articles);
  // Written even when empty: a save without it is from an older version, which recorded nothing.
  return articles.map((article, index) => ({
    label: article.label,
    digest: lineDigest(article.text),
    ...(defines[index] === true ? DEFINES : {}),
    ...(continues[index] === true ? CONTINUES : {}),
    leansOn: references[index] ?? [],
  }));
};
