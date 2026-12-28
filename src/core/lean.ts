import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import type { Assignment } from "./search.js";
import type { Analysis, Conflict } from "./solve.js";
import { commentText } from "./leanComment.js";
import { comparisonsOf, comparisonTable } from "./quantities.js";
import {
  quantityValues,
  type ComparisonOperator,
  type QuantityComparison,
} from "./quantityIntervals.js";

export const MAX_LEAN_CASE_SPLITS = 12;

// conflict: the rules contradict an assumption; refutation: they rule out a situation; model: a
// finite model shows they can hold together.
export type LeanTheorem = { name: string; kind: "conflict" | "refutation" | "model" };

export type LeanSkip = { conflictIndex: number; reason: string };

export type LeanDocument = { source: string; theorems: LeanTheorem[]; skipped: LeanSkip[] };

// The proposition a predicate states about a term: a comparison is written out as one.
type Naming = (predicateId: string, term: string) => string;

// Every name from the reading is quoted, so a predicate or a rule called axiom, lemma or any other
// Lean keyword still reads as a name.
const quoted = (id: string): string => `«${id}»`;
const modelOf = (id: string): string => `model_${id}`;

// _root_ keeps the integers reachable when a predicate of the reading is itself called Int.
const LEAN_INT = "_root_.Int";

const LEAN_OPERATORS: Record<ComparisonOperator, string> = {
  "<": "<",
  "<=": "≤",
  ">": ">",
  ">=": "≥",
  "=": "=",
  "!=": "≠",
};

type Comparisons = Map<string, QuantityComparison>;

const naming =
  (nameOf: (id: string) => string, comparisons: Comparisons): Naming =>
  (predicateId, term) => {
    const comparison = comparisons.get(predicateId);
    if (comparison === undefined) return `${nameOf(predicateId)} ${term}`;
    const operator = LEAN_OPERATORS[comparison.operator];
    return `(${nameOf(comparison.quantity)} ${term} ${operator} ${comparison.value})`;
  };

const leanLiteral = (literal: Literal, term: string, nameOf: Naming): string =>
  `${literal.negated ? "¬ " : ""}${nameOf(literal.predicate, term)}`;

// Pairs neighbours into a balanced tree, so nesting grows with the logarithm of the count; a flat
// chain of many conjuncts exceeds Lean's maximum recursion depth.
const balanced = (parts: string[], pair: (left: string, right: string) => string): string => {
  if (parts.length === 0) return "True";
  if (parts.length === 1) return parts[0];
  const middle = Math.ceil(parts.length / 2);
  return pair(balanced(parts.slice(0, middle), pair), balanced(parts.slice(middle), pair));
};

const leanJoin = (
  literals: Literal[],
  term: string,
  nameOf: Naming,
  operator: "∧" | "∨",
): string => {
  if (literals.length === 0) return operator === "∧" ? "True" : "False";
  return balanced(
    literals.map((literal) => leanLiteral(literal, term, nameOf)),
    (left, right) => `(${left} ${operator} ${right})`,
  );
};

const leanRuleBody = (rule: Rule, term: string, nameOf: Naming): string => {
  const conclusion = leanJoin(
    rule.then.literals,
    term,
    nameOf,
    rule.then.kind === "all" ? "∧" : "∨",
  );
  if (rule.when.length === 0) return conclusion;
  return `(${leanJoin(rule.when, term, nameOf, "∧")}) → (${conclusion})`;
};

export const predicatesIn = (rules: Rule[], assumption: Assumption): string[] => {
  const literals = [
    ...rules.flatMap((rule) => [...rule.when, ...rule.then.literals]),
    ...assumption.literals,
  ];
  return [...new Set(literals.map((literal) => literal.predicate))].sort();
};

type Statement = { predicateIds: string[]; rules: Rule[]; assumption: Assumption };

const binders = (predicateIds: string[], comparisons: Comparisons): string => {
  const plain = predicateIds.filter((id) => !comparisons.has(id));
  const quantities = [
    ...new Set(
      predicateIds.flatMap((id) => {
        const comparison = comparisons.get(id);
        return comparison === undefined ? [] : [comparison.quantity];
      }),
    ),
  ].sort();
  return [
    ...(plain.length === 0 ? [] : [` (${plain.map(quoted).join(" ")} : Entity → Prop)`]),
    ...(quantities.length === 0
      ? []
      : [` (${quantities.map(quoted).join(" ")} : Entity → ${LEAN_INT})`]),
  ].join("");
};

const conflictHeader = (name: string, statement: Statement, comparisons: Comparisons): string[] => {
  const { predicateIds, rules, assumption } = statement;
  const nameOf = naming(quoted, comparisons);
  return [
    `theorem ${name} {Entity : Type}${binders(predicateIds, comparisons)}`,
    ...rules.map(
      (rule) => `    (${quoted(rule.id)} : ∀ t : Entity, ${leanRuleBody(rule, "t", nameOf)})`,
    ),
    assumption.literals.length === 0
      ? "    (witness : Entity) : False := by"
      : `    (witness : Entity) (${quoted(assumption.id)} : ${leanJoin(assumption.literals, "witness", nameOf, "∧")}) : False := by`,
  ];
};

const comparesAny = (predicateIds: string[], comparisons: Comparisons): boolean =>
  predicateIds.some((id) => comparisons.has(id));

// Once every predicate and comparison is split on, a case left open contradicts either a rule
// (simp_all) or the arithmetic of the comparisons it fixed (omega).
const caseFinisher = (predicateIds: string[], comparisons: Comparisons): string =>
  comparesAny(predicateIds, comparisons) ? "first | omega | simp_all" : "simp_all";

// grind gives up within these splits, so a failure falls through to the exhaustive splits; those
// alone run out of Lean's heartbeats once a few inequalities each double the cases.
const GRIND_SPLITS = 9;

// The hypotheses named here end in ', which no identifier the schema accepts can, so they never
// shadow a predicate or a rule.
const caseSplit = (predicateIds: string[], comparisons: Comparisons): string[] => {
  const nameOf = naming(quoted, comparisons);
  const splits = predicateIds.map((id, index) => `by_cases p${index}' : ${nameOf(id, "witness")}`);
  const exhaustive = [...splits, caseFinisher(predicateIds, comparisons)].join(" <;> ");
  if (!comparesAny(predicateIds, comparisons)) return [`  ${exhaustive}`];
  return ["  first", `  | grind (splits := ${GRIND_SPLITS})`, `  | (${exhaustive})`];
};

// A theorem that the rules and the assumption cannot hold together for any one entity.
export const refutationTheorem = (
  name: string,
  rules: Rule[],
  assumption: Assumption,
  comparisons: readonly QuantityComparison[] = [],
): string[] => {
  const predicateIds = predicatesIn(rules, assumption);
  const table = comparisonTable(comparisons);
  return [
    `-- ${commentText(assumption.description)}`,
    ...conflictHeader(name, { predicateIds, rules, assumption }, table),
    ...rules.map((rule) => `  have h_${rule.id}' := ${quoted(rule.id)} witness`),
    ...caseSplit(predicateIds, table),
    "",
  ];
};

const rulesOfConflict = (formalization: Formalization, conflict: Conflict): Rule[] =>
  formalization.rules.filter((rule) => conflict.ruleIds.includes(rule.id));

const predicateDefinitions = (formalization: Formalization, model: Assignment[]): string[] =>
  formalization.predicates.flatMap((predicate) => {
    if (predicate.comparison !== undefined) return [];
    const indices = model.flatMap((assignment, index) => (assignment[predicate.id] ? [index] : []));
    const name = modelOf(predicate.id);
    return [
      `def ${name} (t : Fin ${model.length}) : Prop := t.val ∈ ([${indices.join(", ")}] : List Nat)`,
      `instance (t : Fin ${model.length}) : Decidable (${name} t) := by unfold ${name}; infer_instance`,
    ];
  });

// Each entity's quantities, read back from its comparisons, as one integer list per quantity.
const quantityDefinitions = (formalization: Formalization, model: Assignment[]): string[] => {
  const comparisons = comparisonsOf(formalization);
  const valuesOf = model.map((assignment) => {
    const values = quantityValues(comparisons, assignment);
    if (values === null) throw new Error("モデルの比較の述語に合う量の値がありません");
    return values;
  });
  const quantities = [...new Set(comparisons.map((comparison) => comparison.quantity))];
  return quantities.map((quantity) => {
    const values = valuesOf.map((values) => values[quantity]);
    return `def ${modelOf(quantity)} (t : Fin ${model.length}) : ${LEAN_INT} := ([${values.join(", ")}] : List ${LEAN_INT}).getD t.val 0`;
  });
};

const modelDefinitions = (formalization: Formalization, model: Assignment[]): string[] => [
  ...predicateDefinitions(formalization, model),
  ...quantityDefinitions(formalization, model),
];

// One decide per conjunct: deciding the whole conjunction at once outgrows Lean's limit on the size
// of an instance search once there are many rules.
const proveEachConjunct = (count: number): string => {
  if (count <= 1) return "  decide";
  const holes = Array.from({ length: count }, () => "?_");
  return `  refine ${balanced(holes, (left, right) => `⟨${left}, ${right}⟩`)} <;> decide`;
};

// Deciding a clause builds up to three instances per literal (the literal, its negation, its
// connective) and up to three for the clause (the quantifier, the implication, an empty side).
const INSTANCES_PER_LITERAL = 3;
const INSTANCES_PER_CLAUSE = 3;
const LEAN_DEFAULT_INSTANCE_SIZE = 128;

// A negated inequality is a double negation, one more instance than the other literals build.
const EXTRA_INSTANCES_PER_NEGATED_INEQUALITY = 1;

const literalInstances =
  (comparisons: Comparisons) =>
  (literal: Literal): number =>
    INSTANCES_PER_LITERAL +
    (literal.negated && comparisons.get(literal.predicate)?.operator === "!="
      ? EXTRA_INSTANCES_PER_NEGATED_INEQUALITY
      : 0);

const clauseInstances = (literals: Literal[], comparisons: Comparisons): number =>
  literals.map(literalInstances(comparisons)).reduce((sum, count) => sum + count, 0);

const instanceSizeOption = (
  rules: Rule[],
  existentials: Literal[][],
  comparisons: Comparisons,
): string => {
  const widest = [
    ...rules.map((rule) => [...rule.when, ...rule.then.literals]),
    ...existentials,
  ].reduce((most, literals) => Math.max(most, clauseInstances(literals, comparisons)), 0);
  const size = Math.max(LEAN_DEFAULT_INSTANCE_SIZE, widest + INSTANCES_PER_CLAUSE);
  return `set_option synthInstance.maxSize ${size} in`;
};

// Deciding a model with quantities walks each entity's integer list, so the recursion Lean needs
// grows with the entities; the allowance per entity leaves room over what was measured.
const LEAN_DEFAULT_RECURSION_DEPTH = 512;
const RECURSION_DEPTH_PER_ENTITY = 9;

const recursionDepthOption = (entities: number, comparisons: Comparisons): string[] =>
  comparisons.size === 0
    ? []
    : [
        `set_option maxRecDepth ${Math.max(LEAN_DEFAULT_RECURSION_DEPTH, RECURSION_DEPTH_PER_ENTITY * entities)} in`,
      ];

type ModelClaim = {
  name: string;
  rules: Rule[];
  existentials: Literal[][];
  size: number;
  comparisons: Comparisons;
};

const modelTheorem = ({ name, rules, existentials, size, comparisons }: ModelClaim): string[] => {
  const nameOf = naming(modelOf, comparisons);
  const ruleClauses = rules.map(
    (rule) => `(∀ t : Fin ${size}, ${leanRuleBody(rule, "t", nameOf)})`,
  );
  const assumptionClauses = existentials.map(
    (literals) => `(∃ t : Fin ${size}, ${leanJoin(literals, "t", nameOf, "∧")})`,
  );
  const conjuncts = [...ruleClauses, ...assumptionClauses];
  return [
    ...recursionDepthOption(size, comparisons),
    instanceSizeOption(rules, existentials, comparisons),
    `theorem ${name} :`,
    `    ${balanced(conjuncts, (left, right) => `(${left} ∧\n    ${right})`)} := by`,
    proveEachConjunct(conjuncts.length),
    "",
  ];
};

// A model of the rules in which each list of literals holds for some entity: the entities are the
// assignments, numbered from 0.
export const modelProof = (
  formalization: Formalization,
  model: Assignment[],
  existentials: Literal[][],
  name: string,
): string[] => [
  ...modelDefinitions(formalization, model),
  "",
  ...modelTheorem({
    name,
    rules: formalization.rules,
    existentials,
    size: model.length,
    comparisons: comparisonTable(comparisonsOf(formalization)),
  }),
];

export const caseSplitLimitReason = (predicateCount: number): string | null =>
  predicateCount > MAX_LEAN_CASE_SPLITS
    ? `述語が ${predicateCount} 個あり、Lean で場合分けする上限 ${MAX_LEAN_CASE_SPLITS} 個を超えています`
    : null;

const conflictSkip = (predicateCount: number, conflictIndex: number): LeanSkip | null => {
  const reason = caseSplitLimitReason(predicateCount);
  return reason === null ? null : { conflictIndex, reason };
};

const conflictSection = (
  formalization: Formalization,
  analysis: Analysis,
): Omit<LeanDocument, "source"> & { lines: string[] } => {
  const comparisons = comparisonsOf(formalization);
  const entries = analysis.conflicts.map((conflict, index) => {
    const rules = rulesOfConflict(formalization, conflict);
    const skip = conflictSkip(predicatesIn(rules, conflict.assumption).length, index);
    const name = `conflict_${index + 1}`;
    const lines = skip ? [] : refutationTheorem(name, rules, conflict.assumption, comparisons);
    return { skip, name, lines };
  });
  return {
    lines: entries.flatMap((entry) => entry.lines),
    theorems: entries.flatMap((entry): LeanTheorem[] =>
      entry.skip ? [] : [{ name: entry.name, kind: "conflict" }],
    ),
    skipped: entries.flatMap((entry) => (entry.skip ? [entry.skip] : [])),
  };
};

export const printAxioms = (theorems: LeanTheorem[]): string[] =>
  theorems.map((theorem) => `#print axioms ${theorem.name}`);

export const generateLean = (formalization: Formalization, analysis: Analysis): LeanDocument => {
  const header = [
    `-- tadashi-kun が作った検査用のファイル（対象: ${commentText(formalization.entity)}）`,
    "",
  ];
  if (analysis.model === null) {
    const section = conflictSection(formalization, analysis);
    const source = [...header, ...section.lines, ...printAxioms(section.theorems), ""].join("\n");
    return { source, theorems: section.theorems, skipped: section.skipped };
  }
  const theorems: LeanTheorem[] = [{ name: "consistent", kind: "model" }];
  const existentials = analysis.assumptions.map((assumption) => assumption.literals);
  const body = modelProof(formalization, analysis.model, existentials, "consistent");
  return {
    source: [...header, ...body, ...printAxioms(theorems), ""].join("\n"),
    theorems,
    skipped: [],
  };
};
