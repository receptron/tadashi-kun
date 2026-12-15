import type { Article } from "./articles.js";
import type { Formalization, Rule } from "./schema.js";

// Two lines can share a number such as 第1条; then the rule's source tells which one it covers.
const covers = (rule: Rule, article: Article, labelIsShared: boolean): boolean =>
  rule.article.trim() === article.label && (!labelIsShared || rule.source.includes(article.text));

// An article no rule names was left out; say so rather than let it drop silently.
export const unformalizedArticles = (
  articles: readonly Article[],
  formalization: Formalization,
): Article[] =>
  articles.filter((article) => {
    const shared = articles.filter((other) => other.label === article.label).length > 1;
    return !formalization.rules.some((rule) => covers(rule, article, shared));
  });
