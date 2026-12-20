import { splitArticles, type Article } from "../src/core/articles.js";
import type { SavedWork } from "../src/core/carryOver.js";
import { lineMarks } from "../src/core/lineMarks.js";
import type { Formalization, Rule } from "../src/core/schema.js";
import { lit } from "./helpers.js";

const ruleOf = (article: Article, index: number): Rule => ({
  id: `rule${index + 1}`,
  article: article.label,
  source: `${article.label} ${article.text}`,
  when: [],
  then: { kind: "all", literals: [lit(`P${index + 1}`)] },
});

// One rule per line, its source written with the line's number, and no answers.
export const savedFor = (text: string): SavedWork => {
  const articles = splitArticles(text);
  const formalization: Formalization = {
    entity: "社員",
    predicates: articles.map((_, index) => ({ id: `P${index + 1}`, label: `性質${index + 1}` })),
    rules: articles.map(ruleOf),
    assumptions: [],
    limitations: [],
  };
  return { lines: lineMarks(articles), answers: [], formalization };
};
