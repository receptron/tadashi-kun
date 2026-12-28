import type { Article } from "./articles.js";
import { copiedLines } from "./coverage.js";
import type { Formalization, Literal, Rule } from "./schema.js";

export const MIN_READINGS = 2;
export const MAX_READINGS = 4;
// Past this many properties in one article the truth table is not built; every reading of that
// article is compared as written instead, which can only report more splits, never fewer.
export const MAX_TABLE_VARIABLES = 12;

const FULL_WIDTH = /[\uFF01-\uFF5E]/gu;
const FULL_WIDTH_OFFSET = 0xfee0;
const IDEOGRAPHIC_SPACE = /\u3000/gu;
const WHITESPACE_RUN = /\s+/gu;
const LATIN_OR_DIGIT = /^[A-Za-z0-9]$/u;
// A point right after a Latin letter or digit can belong to a value (report.), so it stays.
const SENTENCE_END = /(?:。|(?<![A-Za-z0-9Ａ-Ｚａ-ｚ０-９])[.．])$/u;
const WRAPPING_BRACKETS = /^「([^「」]*)」$/u;
const QUOTED = /(「[^「」]*」)/u;

const halfWidth = (text: string): string =>
  text.replace(FULL_WIDTH, (char) =>
    String.fromCharCode((char.codePointAt(0) ?? 0) - FULL_WIDTH_OFFSET),
  );

// A space between Latin letters or digits can be part of a value (AB 12, 1 1/2), so one is kept.
const spaceOrNothing = (run: string, offset: number, text: string): string =>
  LATIN_OR_DIGIT.test(text.charAt(offset - 1)) &&
  LATIN_OR_DIGIT.test(text.charAt(offset + run.length))
    ? " "
    : "";

const loosened = (text: string): string =>
  halfWidth(text).replace(IDEOGRAPHIC_SPACE, " ").replace(WHITESPACE_RUN, spaceOrNothing);

// Only these differences are ignored; any other, however small, is a different property. What a
// label quotes inside 「」 is a value and is compared exactly as written.
export const normalizedLabel = (label: string): string =>
  label
    .trim()
    .replace(SENTENCE_END, "")
    .replace(WRAPPING_BRACKETS, "$1")
    .split(QUOTED)
    .map((part) => (QUOTED.test(part) ? part : loosened(part)))
    .join("");

// An atom is the first reading's name for a property, or the property's description when the
// first reading has no such property, so two later readings that add the same one agree.
type Atoms = (predicateId: string) => string;

type Described = { normalized: string; original: string };

const describedOf = (reading: Formalization): Map<string, Described> =>
  new Map(
    reading.predicates.map((predicate) => [
      predicate.id,
      { normalized: normalizedLabel(predicate.label), original: predicate.label },
    ]),
  );

// A property is matched by its description, or, where two descriptions in a reading read alike,
// by its exact description, as long as no other property of that reading is written that way.
const keysOfDescribed = (all: ReadonlyMap<string, Described>, id: string): string[] => {
  const own = all.get(id);
  if (own === undefined) return [];
  const alike = [...all.values()].filter((other) => other.normalized === own.normalized);
  const exact = alike.filter((other) => other.original === own.original);
  return [
    ...(alike.length === 1 ? [JSON.stringify([own.normalized])] : []),
    ...(exact.length === 1 ? [JSON.stringify([own.normalized, own.original])] : []),
  ];
};

const atomsFor = (first: Formalization, reading: Formalization, position: number): Atoms => {
  const firstDescribed = describedOf(first);
  const firstIds = new Map(
    [...firstDescribed.keys()].flatMap((id) =>
      keysOfDescribed(firstDescribed, id).map((key) => [key, id] as const),
    ),
  );
  const described = describedOf(reading);
  return (predicateId) => {
    if (!described.has(predicateId)) return JSON.stringify(["undeclared", position, predicateId]);
    const keys = keysOfDescribed(described, predicateId);
    const [own] = keys;
    if (own === undefined) return JSON.stringify(["ambiguous", position, predicateId]);
    const matched = keys.map((key) => firstIds.get(key)).find((id) => id !== undefined);
    return matched ?? JSON.stringify(["described", own]);
  };
};

type AtomLiteral = { atom: string; negated: boolean };
type AtomRule = { when: AtomLiteral[]; kind: "all" | "any"; then: AtomLiteral[] };

const atomLiteral = (atoms: Atoms, literal: Literal): AtomLiteral => ({
  atom: atoms(literal.predicate),
  negated: literal.negated,
});

const atomRule = (atoms: Atoms, rule: Rule): AtomRule => ({
  when: rule.when.map((literal) => atomLiteral(atoms, literal)),
  kind: rule.then.kind,
  then: rule.then.literals.map((literal) => atomLiteral(atoms, literal)),
});

type Assignment = ReadonlyMap<string, boolean>;

const holds = (assignment: Assignment, literal: AtomLiteral): boolean =>
  (assignment.get(literal.atom) ?? false) !== literal.negated;

const ruleHolds = (assignment: Assignment, rule: AtomRule): boolean => {
  if (!rule.when.every((literal) => holds(assignment, literal))) return true;
  return rule.kind === "all"
    ? rule.then.every((literal) => holds(assignment, literal))
    : rule.then.some((literal) => holds(assignment, literal));
};

// One article's rules taken together; no rule at all is "always holds", like a reading that made
// no formula of the article.
const allHold = (assignment: Assignment, rules: readonly AtomRule[]): boolean =>
  rules.every((rule) => ruleHolds(assignment, rule));

const atomsOf = (rules: readonly AtomRule[]): string[] =>
  rules.flatMap((rule) => [...rule.when, ...rule.then].map((literal) => literal.atom));

const BINARY = 2;

const assignmentAt = (variables: readonly string[], row: number): Assignment =>
  new Map(
    variables.map((variable, bit) => [variable, Math.floor(row / BINARY ** bit) % BINARY === 1]),
  );

const sameTable = (
  variables: readonly string[],
  left: readonly AtomRule[],
  right: readonly AtomRule[],
): boolean =>
  Array.from({ length: BINARY ** variables.length }, (__unused, row) =>
    assignmentAt(variables, row),
  ).every((assignment) => allHold(assignment, left) === allHold(assignment, right));

const literalKey = (literal: AtomLiteral): string =>
  JSON.stringify([literal.atom, literal.negated]);

const sortedUnique = (keys: readonly string[]): string[] => [...new Set(keys)].sort();

const ruleKey = (rule: AtomRule): string =>
  JSON.stringify([
    sortedUnique(rule.when.map(literalKey)),
    rule.kind,
    sortedUnique(rule.then.map(literalKey)),
  ]);

const writtenAlike = (left: readonly AtomRule[], right: readonly AtomRule[]): boolean =>
  JSON.stringify(sortedUnique(left.map(ruleKey))) ===
  JSON.stringify(sortedUnique(right.map(ruleKey)));

type Compare = (left: readonly AtomRule[], right: readonly AtomRule[]) => boolean;

// Decided once per article, so every reading of it is compared the same way.
const compareFor = (rulesByReading: readonly AtomRule[][]): Compare => {
  const variables = [...new Set(rulesByReading.flatMap(atomsOf))];
  return variables.length > MAX_TABLE_VARIABLES
    ? writtenAlike
    : (left, right) => sameTable(variables, left, right);
};

export type ReadingGroup = { members: number[]; rules: Rule[] };

// Where a split is: one line of the section (its index there), every line of the section that
// shares a number when no rule says which, or a number the section does not have.
export type SplitPlace =
  { kind: "line"; index: number } | { kind: "grouped" } | { kind: "outside" };

export type ArticleSplit = { article: string; place: SplitPlace; groups: ReadingGroup[] };

type Placed = { rule: Rule; place: Place };

type Place = { article: string; place: SplitPlace };

const keyOf = ({ article, place }: Place): string =>
  JSON.stringify([article, place.kind, place.kind === "line" ? place.index : null]);

const repeatedLabels = (articles: readonly Article[]): Set<string> =>
  new Set(
    articles
      .map((article) => article.label)
      .filter((label, index, labels) => labels.indexOf(label) !== index),
  );

const placeOf = (articles: readonly Article[], rule: Rule, copied: Article | undefined): Place => {
  const article = rule.article;
  const index = articles.findIndex((line) => line.label === article);
  if (index === -1) return { article, place: { kind: "outside" } };
  if (!repeatedLabels(articles).has(article)) return { article, place: { kind: "line", index } };
  return copied === undefined
    ? { article, place: { kind: "grouped" } }
    : { article, place: { kind: "line", index: articles.indexOf(copied) } };
};

// A number two lines share is told apart by the line its rule copied, when that is certain.
const placedRules = (articles: readonly Article[], reading: Formalization): Placed[] => {
  const copied = copiedLines(articles, reading);
  return reading.rules.map((rule, index) => ({
    rule,
    place: placeOf(articles, rule, copied[index]),
  }));
};

// When any reading leaves a shared number's line open, every reading's rules of that number are
// compared together, so no line is compared against a group that holds part of it.
const groupedNumbers = (placed: readonly Placed[][]): Set<string> =>
  new Set(
    placed
      .flat()
      .filter((item) => item.place.place.kind === "grouped")
      .map((item) => item.place.article),
  );

const scoped = (place: Place, grouped: ReadonlySet<string>): Place =>
  grouped.has(place.article) && place.place.kind === "line"
    ? { article: place.article, place: { kind: "grouped" } }
    : place;

const placesInOrder = (
  articles: readonly Article[],
  readings: readonly Formalization[],
  grouped: ReadonlySet<string>,
): Place[] => {
  const lines = articles.map((article, index): Place =>
    scoped({ article: article.label, place: { kind: "line", index } }, grouped),
  );
  const outside = readings
    .flatMap((reading) => reading.rules.map((rule) => rule.article))
    .filter((article) => !articles.some((line) => line.label === article))
    .map((article): Place => ({ article, place: { kind: "outside" } }));
  const all = [...lines, ...outside];
  return all.filter(
    (place, index) => all.findIndex((other) => keyOf(other) === keyOf(place)) === index,
  );
};

type ArticleReadings = { atomRules: AtomRule[][]; rules: Rule[][]; entities: string[] };

// The subject counts too: an obligation on the employee is not one on the employer.
const sameFor = ({ atomRules, entities }: ArticleReadings) => {
  const same = compareFor(atomRules);
  return (left: number, right: number): boolean => {
    const leftRules = atomRules[left] ?? [];
    const rightRules = atomRules[right] ?? [];
    const bothWritten = leftRules.length > 0 && rightRules.length > 0;
    if (bothWritten && entities[left] !== entities[right]) return false;
    return same(leftRules, rightRules);
  };
};

// Each reading joins the first group whose first member it means the same as.
const groupsFor = (readings: ArticleReadings): ReadingGroup[] => {
  const same = sameFor(readings);
  return readings.atomRules.reduce<ReadingGroup[]>((groups, __current, index) => {
    const at = groups.findIndex((group) => same(group.members[0] ?? index, index));
    return at === -1
      ? [...groups, { members: [index], rules: readings.rules[index] ?? [] }]
      : groups.map((group, position) =>
          position === at ? { ...group, members: [...group.members, index] } : group,
        );
  }, []);
};

// The first reading is readings[0], so the first group of every split holds it.
export const readingSplits = (
  readings: readonly Formalization[],
  articles: readonly Article[],
): ArticleSplit[] => {
  const [first] = readings;
  if (first === undefined || readings.length < MIN_READINGS) return [];
  const placed = readings.map((reading) => placedRules(articles, reading));
  const grouped = groupedNumbers(placed);
  const atoms = readings.map((reading, index) => atomsFor(first, reading, index));
  const entities = readings.map((reading) => normalizedLabel(reading.entity));
  return placesInOrder(articles, readings, grouped).flatMap((place) => {
    const key = keyOf(place);
    const rules = placed.map((items) =>
      items.filter((item) => keyOf(scoped(item.place, grouped)) === key).map((item) => item.rule),
    );
    const atomRules = rules.map((list, index) => {
      const atomOf = atoms[index] ?? atomsFor(first, first, 0);
      return list.map((rule) => atomRule(atomOf, rule));
    });
    const groups = groupsFor({ atomRules, rules, entities });
    return groups.length < MIN_READINGS ? [] : [{ ...place, groups }];
  });
};
