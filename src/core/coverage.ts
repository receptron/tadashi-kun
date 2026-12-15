import type { Article } from "./articles.js";
import type { Formalization, Rule } from "./schema.js";

// The ways a source can quote one article: its text, or its text after the label.
const quotes = (source: string, article: Article): boolean => {
  const trimmed = source.trim();
  return [article.text, `${article.label}${article.text}`, `${article.label} ${article.text}`]
    .map((form) => form.trim())
    .includes(trimmed);
};

// A rule counts for a line only when it names the line's number and its source does not point
// elsewhere: for a shared number it must quote exactly this line, and for a number of its own it
// must quote this line or no line at all (a source that quotes another line credits nothing).
const covers = (rule: Rule, article: Article, articles: readonly Article[]): boolean => {
  if (rule.article.trim() !== article.label) return false;
  const quoted = articles.filter((other) => quotes(rule.source, other));
  const group = articles.filter((other) => other.label === article.label);
  if (group.length > 1) return quoted.length === 1 && quoted[0] === article;
  return quoted.length === 0 || quoted.includes(article);
};

// An article no rule names was left out; say so rather than let it drop silently.
export const unformalizedArticles = (
  articles: readonly Article[],
  formalization: Formalization,
): Article[] =>
  articles.filter(
    (article) => !formalization.rules.some((rule) => covers(rule, article, articles)),
  );
