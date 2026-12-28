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

type Mode = { written: boolean; same: Compare };

// Decided once per article, so every reading of it is compared the same way.
const modeFor = (rulesByReading: readonly (readonly AtomRule[])[]): Mode => {
  const variables = [...new Set(rulesByReading.flatMap(atomsOf))];
  return variables.length > MAX_TABLE_VARIABLES
    ? { written: true, same: writtenAlike }
    : { written: false, same: (left, right) => sameTable(variables, left, right) };
};

type Side = { rules: readonly AtomRule[]; entity: string };

// The subject counts too: an obligation on the employee is not one on the employer.
const agrees = (same: Compare, left: Side, right: Side): boolean => {
  const bothWritten = left.rules.length > 0 && right.rules.length > 0;
  if (bothWritten && left.entity !== right.entity) return false;
  return same(left.rules, right.rules);
};

export type ReadingGroup = { members: number[]; rules: Rule[] };

// Where a split is: one line of the section (its index there), or a number the section does not
// have.
export type SplitPlace = { kind: "line"; index: number } | { kind: "outside" };

// written: the readings were compared as written there, the article having too many properties.
export type ArticleSplit = {
  article: string;
  place: SplitPlace;
  written: boolean;
  groups: ReadingGroup[];
};

// A rule of a number two lines share whose line no copied text pins down has no place of its own.
type RulePlace = SplitPlace | { kind: "unresolved" };

type Placed = { rule: Rule; article: string; place: RulePlace };

type Place = { article: string; place: SplitPlace };

const keyOf = ({ article, place }: { article: string; place: RulePlace }): string =>
  JSON.stringify([article, place.kind, place.kind === "line" ? place.index : null]);

const repeatedLabels = (articles: readonly Article[]): Set<string> =>
  new Set(
    articles
      .map((article) => article.label)
      .filter((label, index, labels) => labels.indexOf(label) !== index),
  );

const placeOf = (
  articles: readonly Article[],
  repeated: ReadonlySet<string>,
  rule: Rule,
  copied: Article | undefined,
): RulePlace => {
  const index = articles.findIndex((line) => line.label === rule.article);
  if (index === -1) return { kind: "outside" };
  if (!repeated.has(rule.article)) return { kind: "line", index };
  return copied === undefined
    ? { kind: "unresolved" }
    : { kind: "line", index: articles.indexOf(copied) };
};

// A number two lines share is told apart by the line its rule copied, when that is certain.
const placedRules = (articles: readonly Article[], reading: Formalization): Placed[] => {
  const repeated = repeatedLabels(articles);
  const copied = copiedLines(articles, reading);
  return reading.rules.map((rule, index) => ({
    rule,
    article: rule.article,
    place: placeOf(articles, repeated, rule, copied[index]),
  }));
};

const unresolvedIn = (placed: readonly Placed[]): Set<string> =>
  new Set(placed.filter((item) => item.place.kind === "unresolved").map((item) => item.article));

const placesInOrder = (
  articles: readonly Article[],
  readings: readonly Formalization[],
): Place[] => {
  const lines = articles.map((article, index): Place => ({
    article: article.label,
    place: { kind: "line", index },
  }));
  const outside = readings
    .flatMap((reading) => reading.rules.map((rule) => rule.article))
    .filter((article) => !articles.some((line) => line.label === article))
    .map((article): Place => ({ article, place: { kind: "outside" } }));
  const all = [...lines, ...outside];
  return all.filter(
    (place, index) => all.findIndex((other) => keyOf(other) === keyOf(place)) === index,
  );
};

// A number some readings could not place line by line: how many were left out, and whether the
// rest could still be compared (two or more remain, the first among them).
export type LeftOut = { article: string; leftOut: number; compared: boolean };

type Scope = { included: number[]; leftOut: LeftOut[] };

// Only readings that place every rule of a shared number on a line are compared for it; one that
// does not is left out rather than folded in, so it can neither hide nor invent a split.
const scopeOf = (articles: readonly Article[], placed: readonly Placed[][]): Scope[] => {
  const unresolved = placed.map(unresolvedIn);
  return articles.map((article) => {
    const included = unresolved.flatMap((labels, index) =>
      labels.has(article.label) ? [] : [index],
    );
    const leftOut = placed.length - included.length;
    const compared = included[0] === 0 && included.length >= MIN_READINGS;
    return {
      included: compared ? included : [],
      leftOut: leftOut === 0 ? [] : [{ article: article.label, leftOut, compared }],
    };
  });
};

export const leftOutReadings = (
  readings: readonly Formalization[],
  articles: readonly Article[],
): LeftOut[] => {
  const scopes = scopeOf(
    articles,
    readings.map((reading) => placedRules(articles, reading)),
  );
  const all = scopes.flatMap((scope) => scope.leftOut);
  return all.filter(
    (item, index) => all.findIndex((other) => other.article === item.article) === index,
  );
};

type ArticleReadings = { atomRules: AtomRule[][]; rules: Rule[][]; entities: string[] };

const sideOf = ({ atomRules, entities }: ArticleReadings, index: number): Side => ({
  rules: atomRules[index] ?? [],
  entity: entities[index] ?? "",
});

// Each reading joins the first group every member of which it means the same as; one member
// alone could be a reading with no rule, which agrees with readings that disagree with each other.
const groupsFor = (readings: ArticleReadings, mode: Mode): ReadingGroup[] => {
  const same = (left: number, right: number): boolean =>
    agrees(mode.same, sideOf(readings, left), sideOf(readings, right));
  return readings.atomRules.reduce<ReadingGroup[]>((groups, __current, index) => {
    const at = groups.findIndex((group) => group.members.every((member) => same(member, index)));
    return at === -1
      ? [...groups, { members: [index], rules: readings.rules[index] ?? [] }]
      : groups.map((group, position) =>
          position === at ? { ...group, members: [...group.members, index] } : group,
        );
  }, []);
};

const includedFor = (place: Place, scopes: readonly Scope[], count: number): number[] =>
  place.place.kind === "line"
    ? (scopes[place.place.index]?.included ?? [])
    : Array.from({ length: count }, (__unused, index) => index);

// The first reading is readings[0], so the first group of every split holds it.
export const readingSplits = (
  readings: readonly Formalization[],
  articles: readonly Article[],
): ArticleSplit[] => {
  if (readings.length < MIN_READINGS) return [];
  const placed = readings.map((reading) => placedRules(articles, reading));
  const scopes = scopeOf(articles, placed);
  const atoms = readings.map(atomsFor);
  return placesInOrder(articles, readings).flatMap((place) => {
    const included = includedFor(place, scopes, readings.length);
    const key = keyOf(place);
    const rules = included.map((reading) =>
      (placed[reading] ?? []).filter((item) => keyOf(item) === key).map((item) => item.rule),
    );
    const atomRules = included.map((reading, index) => {
      const atomOf = atoms[reading] ?? (() => "");
      return (rules[index] ?? []).map((rule) => atomRule(atomOf, rule));
    });
    const entities = included.map((reading) => comparedLabel(readings[reading]?.entity ?? ""));
    const mode = modeFor(atomRules);
    const groups = groupsFor({ atomRules, rules, entities }, mode).map((group) => ({
      ...group,
      members: group.members.map((member) => included[member] ?? member),
    }));
    return groups.length < MIN_READINGS ? [] : [{ ...place, written: mode.written, groups }];
  });
};

export type GroupCheck = "same" | "differs" | "unplaced";

const sideAt = (articles: readonly Article[], reading: Formalization, key: string): Side => {
  const atomOf = atomsFor(reading);
  const rules = placedRules(articles, reading).filter((item) => keyOf(item) === key);
  return {
    rules: rules.map((item) => atomRule(atomOf, item.rule)),
    entity: comparedLabel(reading.entity),
  };
};

// Whether a reading means at a split's place what every member of one of its groups means, compared
// as that split was; one whose line there cannot be told is neither.
export const followsGroup = (
  readings: readonly Formalization[],
  articles: readonly Article[],
  split: ArticleSplit,
  members: readonly number[],
  candidate: Formalization,
): GroupCheck => {
  const unresolved = unresolvedIn(placedRules(articles, candidate));
  if (split.place.kind === "line" && unresolved.has(split.article)) return "unplaced";
  const key = keyOf(split);
  const own = sideAt(articles, candidate, key);
  const chosen = members.flatMap((member) => {
    const reading = readings[member];
    return reading === undefined ? [] : [sideAt(articles, reading, key)];
  });
  const same = split.written
    ? writtenAlike
    : modeFor([own, ...chosen].map((side) => side.rules)).same;
  return chosen.every((side) => agrees(same, side, own)) ? "same" : "differs";
};
