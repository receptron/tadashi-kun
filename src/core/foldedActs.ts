import { quantitiesOf } from "./quantities.js";
import type { Formalization, Predicate } from "./schema.js";

export type FoldedAct = { folded: string; base: string };

const OPENING = new Set(["（", "("]);
const CLOSING = new Set(["）", ")"]);
// A condition said outright ends in 場合 or とき, with at most a particle after it.
const CONDITION_TAIL = /(?:場合|とき)(?:には|は|に|のみ|だけ)?$/u;
const LEADING_TAIL = /(?:場合|とき)(?:には|は|に)?[、,]?$/u;
const SEPARATORS_ONLY = /^[\s、,]*$/u;

const isPlain = (predicate: Predicate): boolean =>
  predicate.comparison === undefined && predicate.label.trim().length > 0;

// Something has to come before the tail: a bare 「（場合）」 says no condition.
const endsInCondition = (text: string, tail: RegExp): boolean => {
  const found = tail.exec(text);
  return found !== null && text.slice(0, found.index).trim().length > 0;
};

// The inside of one bracket pair that encloses the whole text; null when the first pair closes
// earlier (「（交通費）か否かを通知する（…）」 is two remarks around another act, not one).
const enclosed = (text: string): string | null => {
  const characters = Array.from(text);
  if (!OPENING.has(characters[0] ?? "")) return null;
  const depths = characters.reduce<number[]>((sofar, character) => {
    const step = OPENING.has(character) ? 1 : CLOSING.has(character) ? -1 : 0;
    sofar.push((sofar.at(-1) ?? 0) + step);
    return sofar;
  }, []);
  return depths.indexOf(0) === characters.length - 1 ? characters.slice(1, -1).join("") : null;
};

// The comparison's whole description, with nothing around it but commas and white space.
const isComparisonWithSeparators = (extra: string, labels: readonly string[]): boolean =>
  labels.some((label) => {
    const at = extra.indexOf(label);
    return (
      at >= 0 &&
      SEPARATORS_ONLY.test(extra.slice(0, at)) &&
      SEPARATORS_ONLY.test(extra.slice(at + label.length))
    );
  });

// Only the text beside the shorter description counts: words the act already has are no evidence.
const foldsCondition = (extra: string, leading: boolean, labels: readonly string[]): boolean => {
  if (extra.length === 0) return false;
  if (isComparisonWithSeparators(extra, labels)) return true;
  const inner = enclosed(extra);
  if (inner !== null)
    return endsInCondition(inner, CONDITION_TAIL) || labels.some((label) => inner.includes(label));
  return leading && endsInCondition(extra, LEADING_TAIL);
};

// Either edge may hold the shorter description; each remainder is judged on its own.
const foldsInto = (folded: string, base: string, labels: readonly string[]): boolean =>
  folded.length > base.length &&
  ((folded.startsWith(base) && foldsCondition(folded.slice(base.length).trim(), false, labels)) ||
    (folded.endsWith(base) &&
      foldsCondition(folded.slice(0, folded.length - base.length).trim(), true, labels)));

// A comparison described only by a quantity's name says no more than a bare quantity would.
const comparisonEvidence = (formalization: Formalization): string[] => {
  const names = new Set(quantitiesOf(formalization).map(({ label }) => label.trim()));
  return formalization.predicates
    .filter((predicate) => predicate.comparison !== undefined)
    .map((predicate) => predicate.label.trim())
    .filter((label) => label.length > 0 && !names.has(label));
};

// A plain predicate whose description is another plain predicate's whole description with a
// condition written beside it: the search would take it for a different act. Matched as written,
// so a condition said in other words (交通費が高ければ在宅勤務する) is not seen. Pass the formulas
// as the formalize step made them, so nothing a later reading adds changes the pairs.
export const foldedActPairs = (formalization: Formalization): FoldedAct[] => {
  const plain = formalization.predicates.filter(isPlain);
  const labels = comparisonEvidence(formalization);
  return plain.flatMap((folded) =>
    plain
      .filter((base) => foldsInto(folded.label.trim(), base.label.trim(), labels))
      .map((base) => ({ folded: folded.id, base: base.id })),
  );
};
