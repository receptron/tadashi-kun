import type { Article } from "./articles.js";
import type { Formalization } from "./schema.js";

// An article no rule names was left out; say so rather than let it drop silently.
export const unformalizedArticles = (
  articles: readonly Article[],
  formalization: Formalization,
): Article[] => {
  const named = new Set(formalization.rules.map((rule) => rule.article.trim()));
  return articles.filter((article) => !named.has(article.label));
};
