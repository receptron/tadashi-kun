import { splitArticles, type Article } from "./articles.js";
import type { Formalization, Rule } from "./schema.js";

// A label without its line note: 1.（2行目） and 1.（5行目） both carry the item mark 1.
const itemMark = (label: string): string => label.replace(/（[0-9]+行目）$/, "");

// The body a rule copied. A leading number is dropped only when it is the rule's own number; if
// the source as written is also some line's body, the two readings disagree and nothing is copied.
const copiedBody = (rule: Rule, articles: readonly Article[]): string | undefined => {
  const raw = rule.source.trim();
  const read = splitArticles(raw);
  if (read.length !== 1 || read[0].text === raw) return raw;
  if (itemMark(read[0].label) !== itemMark(rule.article.trim())) return raw;
  return articles.some((article) => article.text === raw) ? undefined : read[0].text;
};

// The one line a rule is confirmed to have copied: its number matches and its body is that line's
// text, and no other line with the number matches. A paraphrase or a partial copy confirms nothing.
const copiedLine = (rule: Rule, articles: readonly Article[]): Article | undefined => {
  const body = copiedBody(rule, articles);
  if (body === undefined) return undefined;
  const label = rule.article.trim();
  const matching = articles.filter((article) => article.label === label && article.text === body);
  return matching.length === 1 ? matching[0] : undefined;
};

// A line no rule is confirmed to have copied is listed, so an omission is never silent.
export const unformalizedArticles = (
  articles: readonly Article[],
  formalization: Formalization,
): Article[] => {
  const copied = new Set(formalization.rules.map((rule) => copiedLine(rule, articles)));
  return articles.filter((article) => !copied.has(article));
};
