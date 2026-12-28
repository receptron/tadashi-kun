import type { Literal } from "./schema.js";
import type { Assignment, Clause } from "./search.js";

export const COMPARISON_OPERATORS = ["<", "<=", ">", ">=", "=", "!="] as const;
export type ComparisonOperator = (typeof COMPARISON_OPERATORS)[number];

// Validated input: value passes isComparableValue and each predicate id has one comparison.
// One predicate that is true exactly when its quantity compares to the value as the operator says.
export type QuantityComparison = {
  predicate: string;
  quantity: string;
  operator: ComparisonOperator;
  value: number;
};

// Over the integers every comparison is "x <= c" or "x = c", or the negation of one.
export type Bound = { kind: "atMost" | "equals"; value: number };
export type CanonicalComparison = { bound: Bound; negated: boolean };

// The bounds shift a value by one, so the outermost safe integers are refused to keep that exact.
export const isComparableValue = (value: number): boolean =>
  Number.isSafeInteger(value) && Math.abs(value) < Number.MAX_SAFE_INTEGER;

const CANONICAL: Record<ComparisonOperator, (value: number) => CanonicalComparison> = {
  "<=": (value) => ({ bound: { kind: "atMost", value }, negated: false }),
  "<": (value) => ({ bound: { kind: "atMost", value: value - 1 }, negated: false }),
  ">": (value) => ({ bound: { kind: "atMost", value }, negated: true }),
  ">=": (value) => ({ bound: { kind: "atMost", value: value - 1 }, negated: true }),
  "=": (value) => ({ bound: { kind: "equals", value }, negated: false }),
  "!=": (value) => ({ bound: { kind: "equals", value }, negated: true }),
};

export const canonicalComparison = (
  operator: ComparisonOperator,
  value: number,
): CanonicalComparison => CANONICAL[operator](value);

const HOLDS: Record<ComparisonOperator, (x: number, value: number) => boolean> = {
  "<=": (x, value) => x <= value,
  "<": (x, value) => x < value,
  ">": (x, value) => x > value,
  ">=": (x, value) => x >= value,
  "=": (x, value) => x === value,
  "!=": (x, value) => x !== value,
};

export const comparisonHolds = (comparison: QuantityComparison, x: number): boolean =>
  HOLDS[comparison.operator](x, comparison.value);

const boundKey = (bound: Bound): string => `${bound.kind}:${bound.value}`;

// The literal that says the comparison's bound holds (x <= c, or x = c).
const boundLiteral = (comparison: QuantityComparison): Literal => ({
  predicate: comparison.predicate,
  negated: canonicalComparison(comparison.operator, comparison.value).negated,
});

const opposite = (literal: Literal): Literal => ({ ...literal, negated: !literal.negated });

const byQuantity = (comparisons: readonly QuantityComparison[]): QuantityComparison[][] => [
  ...comparisons
    .reduce((groups, comparison) => {
      groups.set(comparison.quantity, [...(groups.get(comparison.quantity) ?? []), comparison]);
      return groups;
    }, new Map<string, QuantityComparison[]>())
    .values(),
];

type Speaker = { bound: Bound; literal: Literal };

const boundOf = (comparison: QuantityComparison): Bound =>
  canonicalComparison(comparison.operator, comparison.value).bound;

// The first comparison naming each bound speaks for it; the others are tied to it both ways.
const speakersOf = (comparisons: readonly QuantityComparison[]): Map<string, Speaker> =>
  comparisons.reduce((found, comparison) => {
    const bound = boundOf(comparison);
    if (!found.has(boundKey(bound)))
      found.set(boundKey(bound), { bound, literal: boundLiteral(comparison) });
    return found;
  }, new Map<string, Speaker>());

const sameBoundClauses = (
  comparisons: readonly QuantityComparison[],
  speakers: Map<string, Speaker>,
): Clause[] =>
  comparisons.flatMap((comparison) => {
    const own = boundLiteral(comparison);
    const speaker = speakers.get(boundKey(boundOf(comparison)))?.literal;
    if (speaker === undefined || speaker.predicate === own.predicate) return [];
    return [
      [opposite(own), speaker],
      [own, opposite(speaker)],
    ];
  });

type Bounds = { atMost: Map<number, Literal>; equals: Map<number, Literal> };

const boundsOf = (speakers: Map<string, Speaker>): Bounds => {
  const all = [...speakers.values()];
  const ofKind = (kind: Bound["kind"]): Map<number, Literal> =>
    new Map(
      all
        .filter((speaker) => speaker.bound.kind === kind)
        .map((speaker) => [speaker.bound.value, speaker.literal]),
    );
  return { atMost: ofKind("atMost"), equals: ofKind("equals") };
};

const ascending = (values: Iterable<number>): number[] => [...values].sort((a, b) => a - b);

const literalAt = (map: Map<number, Literal>, value: number): Literal[] => {
  const literal = map.get(value);
  return literal === undefined ? [] : [literal];
};

// x <= a implies x <= b for a < b; neighbours are enough, the rest follows.
const chainClauses = (bounds: Bounds): Clause[] => {
  const values = ascending(bounds.atMost.keys());
  return values
    .slice(1)
    .flatMap((upper, index) => [
      [
        ...literalAt(bounds.atMost, values[index]).map(opposite),
        ...literalAt(bounds.atMost, upper),
      ],
    ]);
};

// x = c sits below the nearest "x <= u" with u >= c and above the nearest "x <= l" with l < c.
const placementClauses = (bounds: Bounds): Clause[] => {
  const limits = ascending(bounds.atMost.keys());
  return ascending(bounds.equals.keys()).flatMap((value) => {
    const equal = literalAt(bounds.equals, value).map(opposite);
    const above = limits.find((limit) => limit >= value);
    const below = limits.filter((limit) => limit < value).at(-1);
    return [
      ...(above === undefined ? [] : [[...equal, ...literalAt(bounds.atMost, above)]]),
      ...(below === undefined
        ? []
        : [[...equal, ...literalAt(bounds.atMost, below).map(opposite)]]),
    ];
  });
};

const exclusionClauses = (bounds: Bounds): Clause[] => {
  const values = ascending(bounds.equals.keys());
  return values.flatMap((value, index) =>
    values
      .slice(index + 1)
      .map((other) => [
        ...literalAt(bounds.equals, value).map(opposite),
        ...literalAt(bounds.equals, other).map(opposite),
      ]),
  );
};

// Between neighbouring limits a < b, x lies in a+1..b; when every one of those is named and
// excluded, nothing is left, which no other clause can see.
const gapClauses = (bounds: Bounds): Clause[] => {
  const limits = ascending(bounds.atMost.keys());
  const named = ascending(bounds.equals.keys());
  return limits.slice(1).flatMap((upper, index) => {
    const lower = limits[index];
    const inside = named.filter((value) => value > lower && value <= upper);
    if (inside.length !== upper - lower) return [];
    return [
      [
        ...literalAt(bounds.atMost, lower),
        ...literalAt(bounds.atMost, upper).map(opposite),
        ...inside.flatMap((value) => literalAt(bounds.equals, value)),
      ],
    ];
  });
};

// Models are exactly what some integer per quantity gives; expects validated QuantityComparison.
export const quantityClauses = (comparisons: readonly QuantityComparison[]): Clause[] =>
  byQuantity(comparisons).flatMap((group) => {
    const speakers = speakersOf(group);
    const bounds = boundsOf(speakers);
    return [
      ...sameBoundClauses(group, speakers),
      ...chainClauses(bounds),
      ...placementClauses(bounds),
      ...exclusionClauses(bounds),
      ...gapClauses(bounds),
    ];
  });

const PAIR_CLAUSE_LITERALS = 2;

const placementSize = (bounds: Bounds): number => {
  const limits = ascending(bounds.atMost.keys());
  return ascending(bounds.equals.keys()).reduce(
    (total, value) =>
      total +
      (limits.some((limit) => limit >= value) ? PAIR_CLAUSE_LITERALS : 0) +
      (limits.some((limit) => limit < value) ? PAIR_CLAUSE_LITERALS : 0),
    0,
  );
};

const gapSize = (bounds: Bounds): number => {
  const limits = ascending(bounds.atMost.keys());
  const named = ascending(bounds.equals.keys());
  return limits.slice(1).reduce((total, upper, index) => {
    const lower = limits[index];
    const inside = named.filter((value) => value > lower && value <= upper).length;
    return inside === upper - lower ? total + PAIR_CLAUSE_LITERALS + inside : total;
  }, 0);
};

const groupSize = (group: readonly QuantityComparison[]): number => {
  const speakers = speakersOf(group);
  const bounds = boundsOf(speakers);
  const tied = group.filter(
    (comparison) =>
      speakers.get(boundKey(boundOf(comparison)))?.literal.predicate !== comparison.predicate,
  ).length;
  const limits = bounds.atMost.size;
  const equals = bounds.equals.size;
  return (
    2 * PAIR_CLAUSE_LITERALS * tied +
    PAIR_CLAUSE_LITERALS * Math.max(0, limits - 1) +
    placementSize(bounds) +
    equals * (equals - 1) +
    gapSize(bounds)
  );
};

// The number of literals quantityClauses would emit, without building a clause.
export const quantityClauseSize = (comparisons: readonly QuantityComparison[]): number =>
  byQuantity(comparisons).reduce((total, group) => total + groupSize(group), 0);

type Constraints = {
  lowest: number | null;
  highest: number | null;
  required: number[];
  excluded: number[];
};

const NO_CONSTRAINTS: Constraints = { lowest: null, highest: null, required: [], excluded: [] };

const narrowed = (constraints: Constraints, bound: Bound, holds: boolean): Constraints => {
  if (bound.kind === "equals")
    return holds
      ? { ...constraints, required: [...constraints.required, bound.value] }
      : { ...constraints, excluded: [...constraints.excluded, bound.value] };
  if (holds)
    return {
      ...constraints,
      highest: Math.min(constraints.highest ?? bound.value, bound.value),
    };
  return {
    ...constraints,
    lowest: Math.max(constraints.lowest ?? bound.value + 1, bound.value + 1),
  };
};

const assigned = (
  comparisons: readonly QuantityComparison[],
  assignment: Assignment,
): QuantityComparison[] =>
  comparisons.filter(
    (comparison) =>
      Object.hasOwn(assignment, comparison.predicate) &&
      typeof assignment[comparison.predicate] === "boolean",
  );

const constraintsOf = (
  comparisons: readonly QuantityComparison[],
  assignment: Assignment,
): Constraints =>
  comparisons.reduce((constraints, comparison) => {
    const canonical = canonicalComparison(comparison.operator, comparison.value);
    const holds = assignment[comparison.predicate] !== canonical.negated;
    return narrowed(constraints, canonical.bound, holds);
  }, NO_CONSTRAINTS);

// With no bound at all, the value starts here.
const UNBOUNDED_START = 0;

const stepPast = (start: number, excluded: readonly number[], step: 1 | -1): number =>
  [...new Set(excluded)]
    .sort((a, b) => (a - b) * step)
    .reduce((candidate, value) => (value === candidate ? candidate + step : candidate), start);

const candidateOf = (constraints: Constraints): number => {
  const { lowest, highest, required, excluded } = constraints;
  if (required.length > 0) return required[0];
  if (lowest !== null) return stepPast(lowest, excluded, 1);
  if (highest !== null) return stepPast(highest, excluded, -1);
  return stepPast(UNBOUNDED_START, excluded, 1);
};

// Validated comparisons all of one quantity; unassigned or inherited predicates constrain nothing.
export const quantityValue = (
  comparisons: readonly QuantityComparison[],
  assignment: Assignment,
): number | null => {
  const given = assigned(comparisons, assignment);
  const candidate = candidateOf(constraintsOf(given, assignment));
  const fits = given.every(
    (comparison) => comparisonHolds(comparison, candidate) === assignment[comparison.predicate],
  );
  return fits ? candidate : null;
};

// One value per quantity, or null if some quantity has none; expects validated QuantityComparison.
export const quantityValues = (
  comparisons: readonly QuantityComparison[],
  assignment: Assignment,
): Record<string, number> | null =>
  byQuantity(comparisons).reduce<Record<string, number> | null>((found, group) => {
    if (found === null) return null;
    const value = quantityValue(group, assignment);
    return value === null ? null : { ...found, [group[0].quantity]: value };
  }, {});
