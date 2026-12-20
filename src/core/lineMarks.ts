import type { Article } from "./articles.js";
import { shortDigest } from "./sourceChange.js";
import type { LineMark } from "./state.js";

// A definition changes how other lines read, so a change to one is never checked line by line.
const DEFINITION_HEAD = /「[^」]+」\s*とは/;
const DEFINITION_TAIL = /(?:をいう|をいいます)(?:。|$)/;
const DEFINED_FROM_HERE = /以下(?:「[^」]+」|『[^』]+』|同じ)/;
const SENTENCE_END = /。$/;

export const isDefinition = (text: string): boolean =>
  [DEFINITION_HEAD, DEFINITION_TAIL, DEFINED_FROM_HERE].some((pattern) =>
    pattern.test(text.trim()),
  );

// A definition whose sentence does not end on its line goes on into the lines after it.
const definitionFlags = (articles: readonly Article[]): boolean[] => {
  const flags: boolean[] = [];
  articles.forEach((article, index) => {
    const previous = articles[index - 1]?.text.trim() ?? "";
    const continues = flags[index - 1] === true && !SENTENCE_END.test(previous);
    flags.push(continues || isDefinition(article.text));
  });
  return flags;
};

export const lineDigest = (text: string): string => shortDigest(text.trim());

export const lineMarks = (articles: readonly Article[]): LineMark[] => {
  const defines = definitionFlags(articles);
  return articles.map((article, index) =>
    defines[index] === true
      ? { label: article.label, digest: lineDigest(article.text), defines: true }
      : { label: article.label, digest: lineDigest(article.text) },
  );
};
