import { renderedLine, splitArticles, type Article } from "./articles.js";
import type { Formalization, Rule } from "./schema.js";

// A label without its line note: 1.（2行目） and 1.（5行目） both carry the item mark 1.
const itemMark = (label: string): string => label.replace(/（[0-9]+行目）$/, "");

// The lines, looked up by text, by number and text, and by item mark and text, built once so
// each rule costs one lookup however many lines share a number.
type LineIndex = {
  byText: Map<string, Article[]>;
  byRendered: Map<string, Article[]>;
  byLabel: Map<string, Article[]>;
  byMark: Map<string, Article[]>;
};

const keyOf = (first: string, second: string): string => JSON.stringify([first, second]);

// Two lines under one key already make it ambiguous, so a bucket never holds more than two.
const AMBIGUOUS = 2;

const grouped = (articles: readonly Article[], key: (article: Article) => string) =>
  articles.reduce((groups, article) => {
    const bucket = groups.get(key(article)) ?? [];
    if (bucket.length < AMBIGUOUS) groups.set(key(article), [...bucket, article]);
    return groups;
  }, new Map<string, Article[]>());

const indexLines = (articles: readonly Article[]): LineIndex => ({
  byText: grouped(articles, (article) => article.text),
  byRendered: grouped(articles, renderedLine),
  byLabel: grouped(articles, (article) => keyOf(article.label, article.text)),
  byMark: grouped(articles, (article) => keyOf(itemMark(article.label), article.text)),
});

// The lines a source can be read as: the source as written, as some line's text or as a line
// exactly as the prompt showed it (「2行目 署名する。」); and, when it starts with a number, the line
// with that number and the rest as its text. A rule with the wrong number,
// or a source that reads as two different lines, confirms nothing.
const readings = (rule: Rule, lines: LineIndex): Article[] => {
  const raw = rule.source.trim();
  const read = splitArticles(raw);
  const numbered = read.length === 1 && read[0].text !== raw ? read[0] : undefined;
  const asShown = lines.byRendered.get(raw) ?? [];
  // A source that is some line as shown may also be another line's bare text, under any label.
  const asText = asShown.length > 0 ? (lines.byText.get(raw) ?? []) : [];
  if (numbered === undefined) {
    const sameLabel = lines.byLabel.get(keyOf(rule.article.trim(), raw)) ?? [];
    return [...new Set([...sameLabel, ...asShown, ...asText])];
  }
  const byNumber = lines.byMark.get(keyOf(itemMark(numbered.label), numbered.text)) ?? [];
  return [...new Set([...(lines.byText.get(raw) ?? []), ...byNumber, ...asShown])];
};

const copiedLine = (rule: Rule, lines: LineIndex): Article | undefined => {
  const found = readings(rule, lines);
  return found.length === 1 && found[0].label === rule.article.trim() ? found[0] : undefined;
};

// The line each rule was copied from, in the order of the rules; undefined where no one line is sure.
export const copiedLines = (
  articles: readonly Article[],
  formalization: Formalization,
): (Article | undefined)[] => {
  const lines = indexLines(articles);
  return formalization.rules.map((rule) => copiedLine(rule, lines));
};

// A line no rule is confirmed to have copied is listed, so an omission is never silent.
export const unformalizedArticles = (
  articles: readonly Article[],
  formalization: Formalization,
): Article[] => {
  const copied = new Set(copiedLines(articles, formalization));
  return articles.filter((article) => !copied.has(article));
};

// Shown with every result read against the text, so a check from saved formulas still names the lines
// it never looked at.
export const UNFORMALIZED_HEADING =
  "式にしなかった条文（どの式とも結び付けられなかった行。多くは調べていません）:";

export const describeUnformalized = (
  articles: readonly Article[],
  formalization: Formalization,
): string[] => {
  const left = unformalizedArticles(articles, formalization);
  return left.length === 0
    ? []
    : ["", UNFORMALIZED_HEADING, ...left.map((article) => `  - ${article.label} ${article.text}`)];
};
