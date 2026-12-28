import type { Article } from "./articles.js";
import { copiedLines } from "./coverage.js";
import type { Formalization, Literal, Rule } from "./schema.js";

export const MIN_READINGS = 2;
export const MAX_READINGS = 4;
// Past this many properties in one article the truth table is not built; every reading of that
// article is compared as written instead, which can only report more splits, never fewer.
export const MAX_TABLE_VARIABLES = 12;

const LABEL_NOISE = /[\s。、「」]/gu;
// A point or comma between two digits is part of a number (1.5日 is not 15日); elsewhere it is noise.
const LOOSE_SEPARATOR = /(?<![0-9])[.,]|[.,](?![0-9])/gu;

// The description, not the name, says which property a predicate is.
export const normalizedLabel = (label: string): string =>
  label.normalize("NFKC").replace(LABEL_NOISE, "").replace(LOOSE_SEPARATOR, "");

// An atom is the first reading's name for a property, or the property's description when the
// first reading has no such property, so two later readings that add the same one agree.
type Atoms = (predicateId: string) => string;

const labelsOf = (reading: Formalization): Map<string, string> =>
  new Map(reading.predicates.map((predicate) => [predicate.id, normalizedLabel(predicate.label)]));

// Two names in one reading that read alike are still two properties, so neither is matched.
const collidingLabels = (labels: ReadonlyMap<string, string>): Set<string> => {
  const all = [...labels.values()];
  return new Set(all.filter((label, index) => all.indexOf(label) !== index));
};

const atomsFor = (first: Formalization, reading: Formalization, position: number): Atoms => {
  const firstLabels = labelsOf(first);
  const firstCollisions = collidingLabels(firstLabels);
  const firstIds = new Map(
    [...firstLabels]
      .filter(([, label]) => !firstCollisions.has(label))
      .map(([id, label]) => [label, id]),
  );
  const labels = labelsOf(reading);
  const collisions = collidingLabels(labels);
  return (predicateId) => {
    const label = labels.get(predicateId);
    if (label === undefined) return JSON.stringify(["undeclared", position, predicateId]);
    if (collisions.has(label)) return JSON.stringify(["colliding", position, predicateId]);
    return firstIds.get(label) ?? JSON.stringify(["described", label]);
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

type Keyed = { rule: Rule; key: string };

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
const keyedRules = (articles: readonly Article[], reading: Formalization): Keyed[] => {
  const copied = copiedLines(articles, reading);
  return reading.rules.map((rule, index) => ({
    rule,
    key: keyOf(placeOf(articles, rule, copied[index])),
  }));
};

const placesInOrder = (
  articles: readonly Article[],
  readings: readonly Formalization[],
): Place[] => {
  const repeated = repeatedLabels(articles);
  const lines = articles.flatMap((article, index): Place[] => [
    { article: article.label, place: { kind: "line", index } },
    ...(repeated.has(article.label)
      ? [{ article: article.label, place: { kind: "grouped" as const } }]
      : []),
  ]);
  const outside = readings
    .flatMap((reading) => reading.rules.map((rule) => rule.article))
    .filter((article) => !articles.some((line) => line.label === article))
    .map((article): Place => ({ article, place: { kind: "outside" } }));
  const all = [...lines, ...outside];
  return all.filter(
    (place, index) => all.findIndex((other) => keyOf(other) === keyOf(place)) === index,
  );
};

type ArticleReadings = { atomRules: AtomRule[][]; rules: Rule[][] };

// Each reading joins the first group whose first member it means the same as.
const groupsFor = ({ atomRules, rules }: ArticleReadings): ReadingGroup[] => {
  const same = compareFor(atomRules);
  return atomRules.reduce<ReadingGroup[]>((groups, current, index) => {
    const at = groups.findIndex((group) =>
      same(atomRules[group.members[0] ?? index] ?? [], current),
    );
    return at === -1
      ? [...groups, { members: [index], rules: rules[index] ?? [] }]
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
  const keyed = readings.map((reading) => keyedRules(articles, reading));
  const atoms = readings.map((reading, index) => atomsFor(first, reading, index));
  return placesInOrder(articles, readings).flatMap((place) => {
    const key = keyOf(place);
    const rules = keyed.map((items) =>
      items.filter((item) => item.key === key).map((item) => item.rule),
    );
    const atomRules = rules.map((list, index) => {
      const atomOf = atoms[index] ?? atomsFor(first, first, 0);
      return list.map((rule) => atomRule(atomOf, rule));
    });
    const groups = groupsFor({ atomRules, rules });
    return groups.length < MIN_READINGS ? [] : [{ ...place, groups }];
  });
};
