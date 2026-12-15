import type { Article } from "./articles.js";
import type { Formalization, Rule } from "./schema.js";

// The ways a source can quote one article: its text, or its text after the label.
const quotes = (source: string, article: Article): boolean => {
  const trimmed = source.trim();
  return [article.text, `${article.label}${article.text}`, `${article.label} ${article.text}`]
    .map((form) => form.trim())
    .includes(trimmed);
};

// For a number two lines share, a rule counts only when its source quotes exactly one of them;
// a source that fits both, or neither, leaves both listed as not formalized.
const covers = (rule: Rule, article: Article, group: readonly Article[]): boolean => {
  if (rule.article.trim() !== article.label) return false;
  if (group.length === 1) return true;
  const quoted = group.filter((member) => quotes(rule.source, member));
  return quoted.length === 1 && quoted[0] === article;
};

// An article no rule names was left out; say so rather than let it drop silently.
export const unformalizedArticles = (
  articles: readonly Article[],
  formalization: Formalization,
): Article[] =>
  articles.filter((article) => {
    const group = articles.filter((other) => other.label === article.label);
    return !formalization.rules.some((rule) => covers(rule, article, group));
  });
