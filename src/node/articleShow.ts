import { articleListLines } from "../core/articleList.js";
import type { Article } from "../core/articles.js";
import { secretsIn, sentUnhiddenNotice } from "../core/secrets.js";

export const shownArticleLines = (articles: Article[], mayAsk: boolean): string[] => {
  const lines = articleListLines(articles, mayAsk);
  return [...lines, ...sentUnhiddenNotice(lines, secretsIn(process.env))];
};
