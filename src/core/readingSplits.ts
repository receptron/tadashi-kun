import type { Article } from "./articles.js";
import { copiedLines } from "./coverage.js";
import { comparisonOf, comparisonProblems, quantitiesOf, quantityKey } from "./quantities.js";
import {
  canonicalComparison,
  quantityValues,
  type Bound,
  type QuantityComparison,
} from "./quantityIntervals.js";
import type { Formalization, Literal, Predicate, Rule } from "./schema.js";

export const MIN_READINGS = 2;
export const MAX_READINGS = 4;
// Past this many properties in one article the truth table is not built; every reading of that
// article is compared as written instead, which can only report more splits, never fewer.
export const MAX_TABLE_VARIABLES = 12;

// Only the spaces around a description are ignored: any other difference, even one that means
// nothing, is another property, which reports more splits rather than hiding one.
export const comparedLabel = (label: string): string => label.trim();

// A compared property is its quantity, told apart by name and unit, and the bound it puts on it;
// the same comparison written another way ("> 5", ">= 6") is the same property.
type ComparedAtom = { quantity: string; bound: Bound };

type Atom = { key: string; flipped: boolean; compared: ComparedAtom | null };

// A property is its description when that is written once in its reading, so the same atom is
// chosen whatever order the readings come in; otherwise it is told apart by its name.
type Atoms = (predicateId: string) => Atom;

const quantityOf = (reading: Formalization, quantityId: string): string => {
  const quantity = quantitiesOf(reading).find((candidate) => candidate.id === quantityId);
  // One element, so no declared name and unit (always two) can read the same.
  return quantity === undefined ? JSON.stringify([quantityId]) : quantityKey(quantity);
};

const comparedAtom = (reading: Formalization, comparison: QuantityComparison): Atom => {
  const { bound, negated } = canonicalComparison(comparison.operator, comparison.value);
  const quantity = quantityOf(reading, comparison.quantity);
  return {
    key: JSON.stringify(["compared", quantity, bound.kind, bound.value]),
    flipped: negated,
    compared: { quantity, bound },
  };
};

const validComparison = (predicate: Predicate): QuantityComparison | null => {
  const comparison = comparisonOf(predicate);
  return comparison === null || comparisonProblems([comparison]).length > 0 ? null : comparison;
};

const plainAtom = (key: string): Atom => ({ key, flipped: false, compared: null });

const atomsFor = (reading: Formalization): Atoms => {
  const comparisons = new Map(
    reading.predicates.flatMap((predicate) => {
      const comparison = validComparison(predicate);
      return comparison === null ? [] : [[predicate.id, comparison] as const];
    }),
  );
  const labels = new Map(
    reading.predicates
      .filter((predicate) => !comparisons.has(predicate.id))
      .map((predicate) => [predicate.id, comparedLabel(predicate.label)]),
  );
  const all = [...labels.values()];
  return (predicateId) => {
    const comparison = comparisons.get(predicateId);
    if (comparison !== undefined) return comparedAtom(reading, comparison);
    const label = labels.get(predicateId);
    if (label === undefined) return plainAtom(JSON.stringify(["undeclared", predicateId]));
    return all.indexOf(label) === all.lastIndexOf(label)
      ? plainAtom(JSON.stringify(["described", label]))
      : plainAtom(JSON.stringify(["written twice", label, predicateId]));
  };
};

type AtomLiteral = { atom: string; negated: boolean; compared: ComparedAtom | null };
type AtomRule = { when: AtomLiteral[]; kind: "all" | "any"; then: AtomLiteral[] };

const atomLiteral = (atoms: Atoms, literal: Literal): AtomLiteral => {
  const atom = atoms(literal.predicate);
  return { atom: atom.key, negated: literal.negated !== atom.flipped, compared: atom.compared };
};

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

// Each compared atom as a comparison of its own, so the interval rule can be asked about a row.
const boundComparisons = (rules: readonly AtomRule[]): QuantityComparison[] => {
  const literals = rules.flatMap((rule) => [...rule.when, ...rule.then]);
  return [
    ...new Map(
      literals.flatMap(({ atom, compared }) =>
        compared === null
          ? []
          : [
              [
                atom,
                {
                  predicate: atom,
                  quantity: compared.quantity,
                  operator: compared.bound.kind === "atMost" ? "<=" : "=",
                  value: compared.bound.value,
                } satisfies QuantityComparison,
              ] as const,
            ],
      ),
    ).values(),
  ];
};

// A row no integers can give ("x > 5" and "x <= 5" both true) says nothing about either reading.
const possible =
  (comparisons: readonly QuantityComparison[]) =>
  (assignment: Assignment): boolean =>
    comparisons.length === 0 ||
    quantityValues(comparisons, Object.fromEntries(assignment)) !== null;

const sameTable = (
  variables: readonly string[],
  comparisons: readonly QuantityComparison[],
  left: readonly AtomRule[],
  right: readonly AtomRule[],
): boolean =>
  Array.from({ length: BINARY ** variables.length }, (__unused, row) =>
    assignmentAt(variables, row),
  )
    .filter(possible(comparisons))
    .every((assignment) => allHold(assignment, left) === allHold(assignment, right));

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
  if (variables.length > MAX_TABLE_VARIABLES) return { written: true, same: writtenAlike };
  const comparisons = boundComparisons(rulesByReading.flat());
  return {
    written: false,
    same: (left, right) => sameTable(variables, comparisons, left, right),
  };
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
