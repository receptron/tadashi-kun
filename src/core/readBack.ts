import { renderedLine, type Article } from "./articles.js";
import { copiedLines } from "./coverage.js";
import { describeRule } from "./explain.js";
import type { Formalization } from "./schema.js";

export type Reading = { id: string; text: string };

// One line of the document and what its formulas say when read back, so the two can be compared.
export type ReadBackItem = { line: string; readings: Reading[] };

export type ReadBackPlan = { items: ReadBackItem[]; unmatched: string[] };

// Grouped by the line each rule was copied from, in the document's order; a rule whose line is not
// sure (a wrong number, a source two lines share) is set aside rather than compared with a guess.
export const readBackPlan = (
  formalization: Formalization,
  articles: readonly Article[],
): ReadBackPlan => {
  const lines = copiedLines(articles, formalization);
  const unmatched = formalization.rules
    .filter((__, index) => lines[index] === undefined)
    .map((rule) => rule.id);
  const items = articles.flatMap((article) => {
    const readings = formalization.rules
      .filter((__, index) => lines[index] === article)
      .map((rule) => ({ id: rule.id, text: describeRule(formalization, rule) }));
    return readings.length === 0 ? [] : [{ line: renderedLine(article), readings }];
  });
  return { items, unmatched };
};
