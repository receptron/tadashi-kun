import { renderedLine, type Article } from "./articles.js";
import { copiedLines } from "./coverage.js";
import { describeRule } from "./explain.js";
import type { Formalization } from "./schema.js";
import { SECTION_CHARS } from "./sections.js";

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

const sizeOf = (item: ReadBackItem): number => Array.from(JSON.stringify(item)).length;

type Packing = { batches: ReadBackItem[][]; lastSize: number };

// One line's formulas always travel together; a line larger than the budget goes alone.
export const readBackBatches = (
  items: readonly ReadBackItem[],
  budget_chars: number = SECTION_CHARS,
): ReadBackItem[][] =>
  items.reduce<Packing>(
    (packing, item) => {
      const size = sizeOf(item);
      const last = packing.batches.at(-1);
      if (last === undefined || packing.lastSize + size > budget_chars) {
        packing.batches.push([item]);
        return { batches: packing.batches, lastSize: size };
      }
      last.push(item);
      return { batches: packing.batches, lastSize: packing.lastSize + size };
    },
    { batches: [], lastSize: 0 },
  ).batches;
