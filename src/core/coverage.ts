import { splitArticles, type Article } from "./articles.js";
import type { Formalization, Rule } from "./schema.js";

// The text a rule copied, as written and without a leading number such as 第 １ 条 or 1., read
// the same way the document's own lines are read.
const copiedTexts = (source: string): string[] => {
  const read = splitArticles(source);
  return read.length === 1 ? [source.trim(), read[0].text] : [source.trim()];
};

// A rule counts for a line only when it names the line's number and the text it copied is that
// line's text, read either way, and no other line with the same number matches. Anything else, a
// paraphrase included, leaves the line listed, because the coverage could not be confirmed.
const covers = (rule: Rule, article: Article, articles: readonly Article[]): boolean => {
  if (rule.article.trim() !== article.label) return false;
  const texts = copiedTexts(rule.source);
  const matching = articles.filter(
    (other) => other.label === article.label && texts.includes(other.text),
  );
  return matching.length === 1 && matching[0] === article;
};

export const unformalizedArticles = (
  articles: readonly Article[],
  formalization: Formalization,
): Article[] =>
  articles.filter(
    (article) => !formalization.rules.some((rule) => covers(rule, article, articles)),
  );
