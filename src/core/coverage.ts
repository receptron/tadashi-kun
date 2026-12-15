import { splitArticles, type Article } from "./articles.js";
import type { Formalization, Rule } from "./schema.js";

// A label without its line note: 1.（2行目） and 1.（5行目） both carry the item mark 1.
const itemMark = (label: string): string => label.replace(/（[0-9]+行目）$/, "");

// The lines a source can be read as: the source as written, as some line's text; and, when it starts
// with a number, the line with that number and the rest as its text. A rule with the wrong number,
// or a source that reads as two different lines, confirms nothing.
const readings = (rule: Rule, articles: readonly Article[]): Article[] => {
  const raw = rule.source.trim();
  const label = rule.article.trim();
  const read = splitArticles(raw);
  const numbered = read.length === 1 && read[0].text !== raw ? read[0] : undefined;
  if (numbered === undefined)
    return articles.filter((article) => article.label === label && article.text === raw);
  const byNumber = articles.filter(
    (article) =>
      itemMark(article.label) === itemMark(numbered.label) && article.text === numbered.text,
  );
  return [...new Set([...articles.filter((article) => article.text === raw), ...byNumber])];
};

const copiedLine = (rule: Rule, articles: readonly Article[]): Article | undefined => {
  const found = readings(rule, articles);
  return found.length === 1 && found[0].label === rule.article.trim() ? found[0] : undefined;
};

// A line no rule is confirmed to have copied is listed, so an omission is never silent.
export const unformalizedArticles = (
  articles: readonly Article[],
  formalization: Formalization,
): Article[] => {
  const copied = new Set(formalization.rules.map((rule) => copiedLine(rule, articles)));
  return articles.filter((article) => !copied.has(article));
};
