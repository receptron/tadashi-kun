import type { Article } from "./articles.js";
import { copiedLines } from "./coverage.js";
import type { Formalization, Literal, Rule } from "./schema.js";

export const MIN_READINGS = 2;
export const MAX_READINGS = 4;
// Past this many properties in one article the truth table is not built; every reading of that
// article is compared as written instead, which can only report more splits, never fewer.
export const MAX_TABLE_VARIABLES = 12;

// Only the spaces around a description are ignored: any other difference, even one that means
// nothing, is another property, which reports more splits rather than hiding one.
export const comparedLabel = (label: string): string => label.trim();

// A property is its description when that is written once in its reading, so the same atom is
// chosen whatever order the readings come in; otherwise it is told apart by its name.
type Atoms = (predicateId: string) => string;

const atomsFor = (reading: Formalization): Atoms => {
  const labels = new Map(
    reading.predicates.map((predicate) => [predicate.id, comparedLabel(predicate.label)]),
  );
  const all = [...labels.values()];
  return (predicateId) => {
    const label = labels.get(predicateId);
    if (label === undefined) return JSON.stringify(["undeclared", predicateId]);
    return all.indexOf(label) === all.lastIndexOf(label)
      ? JSON.stringify(["described", label])
      : JSON.stringify(["written twice", label, predicateId]);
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

// Each reading joins the first group every member of which it means the same as; one member
// alone could be a reading with no rule, which agrees with readings that disagree with each other.
const groupsFor = (readings: ArticleReadings): ReadingGroup[] => {
  const same = sameFor(readings);
  return readings.atomRules.reduce<ReadingGroup[]>((groups, __current, index) => {
    const at = groups.findIndex((group) => group.members.every((member) => same(member, index)));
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
  const atoms = readings.map(atomsFor);
  const entities = readings.map((reading) => comparedLabel(reading.entity));
  return placesInOrder(articles, readings, grouped).flatMap((place) => {
    const key = keyOf(place);
    const rules = placed.map((items) =>
      items.filter((item) => keyOf(scoped(item.place, grouped)) === key).map((item) => item.rule),
    );
    const atomRules = rules.map((list, index) => {
      const atomOf = atoms[index] ?? atomsFor(first);
      return list.map((rule) => atomRule(atomOf, rule));
    });
    const groups = groupsFor({ atomRules, rules, entities });
    return groups.length < MIN_READINGS ? [] : [{ ...place, groups }];
  });
};
