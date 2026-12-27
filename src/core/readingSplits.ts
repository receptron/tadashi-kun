import type { Article } from "./articles.js";
import { copiedLines } from "./coverage.js";
import type { Formalization, Literal, Rule } from "./schema.js";

export const MIN_READINGS = 2;
export const MAX_READINGS = 4;
// Past this many properties in one article the truth table is not built; every reading of that
// article is compared as written instead, which can only report more splits, never fewer.
export const MAX_TABLE_VARIABLES = 12;

const LABEL_NOISE = /[\s。．.、，,「」]/gu;

// The description, not the name, says which property a predicate is.
export const normalizedLabel = (label: string): string =>
  label.normalize("NFKC").replace(LABEL_NOISE, "");

// An atom is the first reading's name for a property, or the property's description when the
// first reading has no such property, so two later readings that add the same one agree.
type Atoms = (predicateId: string) => string;

const atomsFor = (first: Formalization, reading: Formalization): Atoms => {
  const firstIds = new Map(
    first.predicates.map((predicate) => [normalizedLabel(predicate.label), predicate.id]),
  );
  const labels = new Map(
    reading.predicates.map((predicate) => [predicate.id, normalizedLabel(predicate.label)]),
  );
  return (predicateId) => {
    const label = labels.get(predicateId);
    if (label === undefined) return `!${predicateId}`;
    return firstIds.get(label) ?? `?${label}`;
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

const literalKey = (literal: AtomLiteral): string => `${literal.negated ? "¬" : ""}${literal.atom}`;

const sortedKeys = (literals: readonly AtomLiteral[]): string =>
  [...new Set(literals.map(literalKey))].sort().join(",");

const ruleKey = (rule: AtomRule): string =>
  `${sortedKeys(rule.when)}=>${rule.kind}(${sortedKeys(rule.then)})`;

const writtenAlike = (left: readonly AtomRule[], right: readonly AtomRule[]): boolean =>
  [...new Set(left.map(ruleKey))].sort().join(";") ===
  [...new Set(right.map(ruleKey))].sort().join(";");

type Compare = (left: readonly AtomRule[], right: readonly AtomRule[]) => boolean;

// Decided once per article, so every reading of it is compared the same way.
const compareFor = (rulesByReading: readonly AtomRule[][]): Compare => {
  const variables = [...new Set(rulesByReading.flatMap(atomsOf))];
  return variables.length > MAX_TABLE_VARIABLES
    ? writtenAlike
    : (left, right) => sameTable(variables, left, right);
};

export type ReadingGroup = { members: number[]; rules: Rule[] };

export type ArticleSplit = { article: string; line: Article | undefined; groups: ReadingGroup[] };

type Keyed = { rule: Rule; key: string };

const KEY_SEPARATOR = "\u0000";

const repeatedLabels = (articles: readonly Article[]): Set<string> =>
  new Set(
    articles
      .map((article) => article.label)
      .filter((label, index, labels) => labels.indexOf(label) !== index),
  );

// A label that two lines share is told apart by the line its rule copied, when that is certain.
const keyedRules = (articles: readonly Article[], reading: Formalization): Keyed[] => {
  const repeated = repeatedLabels(articles);
  const copied = copiedLines(articles, reading);
  return reading.rules.map((rule, index) => {
    const line = copied[index];
    const key =
      repeated.has(rule.article) && line !== undefined
        ? `${rule.article}${KEY_SEPARATOR}${articles.indexOf(line)}`
        : rule.article;
    return { rule, key };
  });
};

const keysInOrder = (articles: readonly Article[], keyed: readonly Keyed[][]): string[] => {
  const repeated = repeatedLabels(articles);
  const lineKeys = articles.flatMap((article, index) =>
    repeated.has(article.label)
      ? [`${article.label}${KEY_SEPARATOR}${index}`, article.label]
      : [article.label],
  );
  return [...new Set([...lineKeys, ...keyed.flat().map((item) => item.key)])];
};

const lineOf = (articles: readonly Article[], key: string): Article | undefined => {
  const [label, index] = key.split(KEY_SEPARATOR);
  return index === undefined
    ? articles.find((article) => article.label === label)
    : articles[Number(index)];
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
  const atoms = readings.map((reading) => atomsFor(first, reading));
  return keysInOrder(articles, keyed).flatMap((key) => {
    const rules = keyed.map((items) =>
      items.filter((item) => item.key === key).map((item) => item.rule),
    );
    const atomRules = rules.map((list, index) =>
      list.map((rule) => atomRule(atoms[index] ?? atomsFor(first, first), rule)),
    );
    const groups = groupsFor({ atomRules, rules });
    if (groups.length < MIN_READINGS) return [];
    const [label = key] = key.split(KEY_SEPARATOR);
    return [{ article: label, line: lineOf(articles, key), groups }];
  });
};
