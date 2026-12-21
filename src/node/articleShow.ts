import { articleListLines } from "../core/articleList.js";
import type { Article } from "../core/articles.js";
import { secretsIn, sentUnhiddenNotice } from "../core/secrets.js";

// Every list shown before sending: the hidden parts are sent as written.
export const withSentNotice = (lines: string[]): string[] => [
  ...lines,
  ...sentUnhiddenNotice(lines, secretsIn(process.env)),
];

export const shownArticleLines = (articles: Article[], mayAsk: boolean): string[] =>
  withSentNotice(articleListLines(articles, mayAsk));
