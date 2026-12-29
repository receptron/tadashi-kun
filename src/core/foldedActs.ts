import type { Formalization, Predicate } from "./schema.js";

export type FoldedAct = { folded: string; base: string };

const PARENTHESISED = /^[（(](.+)[）)]$/u;
// A condition said outright: something, then 場合 or とき, and at most a particle after it.
const CONDITIONAL = /.(?:場合|とき)(?:には|は|に|のみ|だけ)?$/u;
const LEADING_CLAUSE = /.(?:場合|とき)(?:には|は|に)?[、,]?$/u;
const EDGE_PUNCTUATION = /^[\s、,。:：]+|[\s、,。:：]+$/gu;

const isPlain = (predicate: Predicate): boolean =>
  predicate.comparison === undefined && predicate.label.trim().length > 0;

const conditionIn = (inner: string, comparisonLabels: readonly string[]): boolean =>
  CONDITIONAL.test(inner) || comparisonLabels.some((label) => inner.includes(label));

const isComparisonLabel = (extra: string, comparisonLabels: readonly string[]): boolean =>
  comparisonLabels.includes(extra.replace(EDGE_PUNCTUATION, ""));

// Only the text beside the shorter label counts: words the act already has are no evidence.
const foldsCondition = (
  extra: string,
  leading: boolean,
  comparisonLabels: readonly string[],
): boolean => {
  const inner = PARENTHESISED.exec(extra)?.[1]?.trim();
  if (inner !== undefined) return conditionIn(inner, comparisonLabels);
  if (leading && LEADING_CLAUSE.test(extra)) return true;
  return isComparisonLabel(extra, comparisonLabels);
};

const extraBeside = (folded: string, base: string): { extra: string; leading: boolean } | null => {
  if (folded.length <= base.length) return null;
  if (folded.startsWith(base)) return { extra: folded.slice(base.length).trim(), leading: false };
  if (folded.endsWith(base))
    return { extra: folded.slice(0, folded.length - base.length).trim(), leading: true };
  return null;
};

// A plain predicate whose description is another plain predicate's whole description with a
// condition written beside it: the search would take it for a different act. Matched as written,
// so a condition said in other words (交通費が高ければ在宅勤務する) is not seen.
export const foldedActPairs = (formalization: Formalization): FoldedAct[] => {
  const plain = formalization.predicates.filter(isPlain);
  const comparisonLabels = formalization.predicates
    .filter((predicate) => predicate.comparison !== undefined)
    .map((predicate) => predicate.label.trim())
    .filter((label) => label.length > 0);
  return plain.flatMap((folded) =>
    plain
      .filter((base) => {
        const beside = extraBeside(folded.label.trim(), base.label.trim());
        return (
          beside !== null &&
          beside.extra.length > 0 &&
          foldsCondition(beside.extra, beside.leading, comparisonLabels)
        );
      })
      .map((base) => ({ folded: folded.id, base: base.id })),
  );
};
