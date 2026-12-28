import type { Assumption, Literal, Rule } from "./schema.js";
import type { Clause } from "./search.js";

// Spreading a rule's conditions over each of its conclusions can grow quadratically.
export const MAX_CLAUSE_LITERALS = 1_000_000;

// Read only the two fields, so a literal carrying getters or extra methods means the same thing.
const canonical = (literal: Literal): Literal => ({
  predicate: literal.predicate,
  negated: literal.negated,
});

const negate = (literal: Literal): Literal => ({
  predicate: literal.predicate,
  negated: !literal.negated,
});

const keyOf = (literal: Literal): string => JSON.stringify([literal.predicate, literal.negated]);

const distinct = (literals: Literal[]): Literal[] => [
  ...new Map(literals.map((literal) => [keyOf(literal), canonical(literal)])).values(),
];

// A clause holding both P and not P is always true and constrains nothing.
const isTautology = (clause: Clause): boolean => {
  const keys = new Set(clause.map(keyOf));
  return clause.some((literal) => keys.has(keyOf(negate(literal))));
};

// Conclusions that would only yield always-true clauses are dropped before the conditions are
// copied into each one, so discarded clauses are never built.
const allRuleClauses = (unless: Literal[], then: Literal[]): Clause[] => {
  if (isTautology(unless)) return [];
  const keys = new Set(unless.map(keyOf));
  return then
    .filter((literal) => !keys.has(keyOf(negate(literal))))
    .map((literal) => (keys.has(keyOf(literal)) ? unless : [...unless, literal]));
};

const ruleClauses = (rule: Rule): Clause[] => {
  const unless = distinct(rule.when.map(negate));
  const then = distinct(rule.then.literals);
  if (rule.then.kind === "all") return allRuleClauses(unless, then);
  const clause = distinct([...unless, ...then]);
  return isTautology(clause) ? [] : [clause];
};

// The exact number of literals ruleClauses would emit, without building them.
const allRuleSize = (unless: Literal[], then: Literal[]): number => {
  if (isTautology(unless)) return 0;
  const keys = new Set(unless.map(keyOf));
  return then.reduce((total, literal) => {
    if (keys.has(keyOf(negate(literal)))) return total;
    return total + unless.length + (keys.has(keyOf(literal)) ? 0 : 1);
  }, 0);
};

const ruleSize = (rule: Rule): number => {
  const unless = distinct(rule.when.map(negate));
  const then = distinct(rule.then.literals);
  if (rule.then.kind === "all") return allRuleSize(unless, then);
  const clause = distinct([...unless, ...then]);
  return isTautology(clause) ? 0 : clause.length;
};

// The literals of other clauses searched with these (the quantities' background) count too.
export const fitsClauseForm = (rules: Rule[], assumption: Assumption, otherLiterals = 0): boolean =>
  rules.reduce(
    (total, rule) => total + ruleSize(rule),
    distinct(assumption.literals).length + otherLiterals,
  ) <= MAX_CLAUSE_LITERALS;

// Numbers stand in for predicate names in the keys, so a long name is not copied once per clause.
const keysByCode = () => {
  const codes = new Map<string, number>();
  const codeOf = (predicate: string): number => {
    const known = codes.get(predicate);
    if (known !== undefined) return known;
    codes.set(predicate, codes.size);
    return codes.size - 1;
  };
  return (clause: Clause): string =>
    clause
      .map((literal) => codeOf(literal.predicate) * 2 + (literal.negated ? 1 : 0))
      .sort((left, right) => left - right)
      .join(",");
};

// The same clause twice adds nothing but the cost of looking at it again.
export const toClauses = (rules: Rule[], assumption: Assumption): Clause[] => {
  const keyOfClause = keysByCode();
  const clauses = [
    ...distinct(assumption.literals).map((literal) => [literal]),
    ...rules.flatMap(ruleClauses),
  ];
  return [...new Map(clauses.map((clause) => [keyOfClause(clause), clause])).values()];
};
