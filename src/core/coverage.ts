import type { Article } from "./articles.js";
import type { Formalization, Rule } from "./schema.js";

// A source quotes a line when it is the line's text, or the line's number followed by its text with
// any spacing between them, a full-width space included.
const quotes = (source: string, article: Article): boolean => {
  const trimmed = source.trim();
  const text = article.text.trim();
  if (trimmed === text) return true;
  return trimmed.startsWith(article.label) && trimmed.slice(article.label.length).trim() === text;
};

const labelCounts = (articles: readonly Article[]): Map<string, number> =>
  articles.reduce(
    (counts, article) => counts.set(article.label, (counts.get(article.label) ?? 0) + 1),
    new Map<string, number>(),
  );

// A rule counts for a line only when it names the line's number and its source does not point
// elsewhere: for a shared number it must quote exactly this line, and for a number of its own it
// must quote this line or no line at all (a source that quotes another line credits nothing).
const covers = (rule: Rule, article: Article, quoted: Article[], shared: boolean): boolean => {
  if (rule.article.trim() !== article.label) return false;
  if (shared) return quoted.length === 1 && quoted[0] === article;
  return quoted.length === 0 || quoted.includes(article);
};

// An article no rule names was left out; say so rather than let it drop silently.
export const unformalizedArticles = (
  articles: readonly Article[],
  formalization: Formalization,
): Article[] => {
  const counts = labelCounts(articles);
  const quotedBy = formalization.rules.map((rule) =>
    articles.filter((article) => quotes(rule.source, article)),
  );
  return articles.filter(
    (article) =>
      !formalization.rules.some((rule, index) =>
        covers(rule, article, quotedBy[index], (counts.get(article.label) ?? 0) > 1),
      ),
  );
};
