import { insideAnyOf, occurrences, type Span } from "./labelSpans.js";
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

type Evidence = { labels: readonly string[]; names: readonly string[] };

// Punctuation, symbols and white space frame a remark but say nothing themselves.
const FRAMING = /[\p{P}\p{S}\s]/u;

const insideNameIn = (text: string, names: readonly string[]): ((span: Span) => boolean) =>
  insideAnyOf(
    names.flatMap((name) => occurrences(text, name)),
    text.length,
  );

// Comparison descriptions found in the text, except those lying inside a quantity's name: a name
// alone (海外交通費 holding 交通費) says no more than a bare quantity would.
const comparisonsIn = (text: string, { labels, names }: Evidence): Span[] => {
  const insideName = insideNameIn(text, names);
  return labels.flatMap((label) => occurrences(text, label)).filter((span) => !insideName(span));
};

// The comparison's whole description, with nothing around it but commas and white space.
const isComparisonWithSeparators = (extra: string, found: readonly Span[]): boolean =>
  found.some(
    ({ start, end }) =>
      SEPARATORS_ONLY.test(extra.slice(0, start)) && SEPARATORS_ONLY.test(extra.slice(end)),
  );

// Spans are in UTF-16 units, like the name spans, but one per code point: a surrogate half is no
// symbol, so 💰 must be tested whole.
const codePointSpans = (text: string): Span[] =>
  Array.from(text).reduce<Span[]>((spans, character) => {
    const start = spans.at(-1)?.end ?? 0;
    spans.push({ start, end: start + character.length });
    return spans;
  }, []);

// Something besides quantity names and framing must be written: a remark made only of those
// (支給する（交通費）) may just name what the act is about, so it is never taken for a condition,
// whatever a comparison is called. Framing is skipped wherever it stands, so the edges need no
// separate stripping.
const saysMoreThanQuantities = (extra: string, names: readonly string[]): boolean => {
  const insideName = insideNameIn(extra, names);
  return codePointSpans(extra).some(
    (span) => !FRAMING.test(extra.slice(span.start, span.end)) && !insideName(span),
  );
};

// Only the text beside the shorter description counts: words the act already has are no evidence.
const foldsCondition = (extra: string, leading: boolean, evidence: Evidence): boolean => {
  if (!saysMoreThanQuantities(extra, evidence.names)) return false;
  // Names are matched in the remainder as written: stripping the brackets first could cut a name
  // that begins with one and expose the comparison inside it.
  const found = comparisonsIn(extra, evidence);
  if (isComparisonWithSeparators(extra, found)) return true;
  const inner = enclosed(extra);
  if (inner !== null)
    return (
      endsInCondition(inner, CONDITION_TAIL) ||
      found.some(({ start, end }) => start >= 1 && end <= extra.length - 1)
    );
  return leading && endsInCondition(extra, LEADING_TAIL);
};

// Either edge may hold the shorter description; each remainder is judged on its own.
const foldsInto = (folded: string, base: string, evidence: Evidence): boolean =>
  folded.length > base.length &&
  ((folded.startsWith(base) && foldsCondition(folded.slice(base.length).trim(), false, evidence)) ||
    (folded.endsWith(base) &&
      foldsCondition(folded.slice(0, folded.length - base.length).trim(), true, evidence)));

const evidenceOf = (formalization: Formalization): Evidence => ({
  labels: formalization.predicates
    .filter((predicate) => predicate.comparison !== undefined)
    .map((predicate) => predicate.label.trim())
    .filter((label) => label.length > 0),
  names: quantitiesOf(formalization)
    .map(({ label }) => label.trim())
    .filter((name) => name.length > 0),
});

// A plain predicate whose description is another plain predicate's whole description with a
// condition written beside it: the search would take it for a different act. Matched as written,
// so a condition said in other words (交通費が高ければ在宅勤務する) is not seen. Pass the formulas
// as the formalize step made them, so nothing a later reading adds changes the pairs.
export const foldedActPairs = (formalization: Formalization): FoldedAct[] => {
  const plain = formalization.predicates.filter(isPlain);
  const evidence = evidenceOf(formalization);
  return plain.flatMap((folded) =>
    plain
      .filter((base) => foldsInto(folded.label.trim(), base.label.trim(), evidence))
      .map((base) => ({ folded: folded.id, base: base.id })),
  );
};
