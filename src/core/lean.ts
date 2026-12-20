import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import type { Assignment } from "./search.js";
import type { Analysis, Conflict } from "./solve.js";
import { commentText } from "./leanComment.js";

export const MAX_LEAN_CASE_SPLITS = 12;

export type LeanTheorem = { name: string; kind: "conflict" | "model" };

export type LeanSkip = { conflictIndex: number; reason: string };

export type LeanDocument = { source: string; theorems: LeanTheorem[]; skipped: LeanSkip[] };

type Naming = (predicateId: string) => string;

const plainName: Naming = (predicateId) => predicateId;
const modelName: Naming = (predicateId) => `model_${predicateId}`;

const leanLiteral = (literal: Literal, term: string, nameOf: Naming): string =>
  `${literal.negated ? "¬ " : ""}${nameOf(literal.predicate)} ${term}`;

// Pairs neighbours into a balanced tree, so nesting grows with the logarithm of the count; a flat
// chain of many conjuncts exceeds Lean's maximum recursion depth.
const balanced = (parts: string[], pair: (left: string, right: string) => string): string => {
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

const predicatesIn = (rules: Rule[], assumption: Assumption): string[] => {
  const literals = [
    ...rules.flatMap((rule) => [...rule.when, ...rule.then.literals]),
    ...assumption.literals,
  ];
  return [...new Set(literals.map((literal) => literal.predicate))].sort();
};

const conflictHeader = (
  name: string,
  predicateIds: string[],
  rules: Rule[],
  assumption: Assumption,
): string[] => [
  predicateIds.length === 0
    ? `theorem ${name} {Entity : Type}`
    : `theorem ${name} {Entity : Type} (${predicateIds.join(" ")} : Entity → Prop)`,
  ...rules.map((rule) => `    (${rule.id} : ∀ t : Entity, ${leanRuleBody(rule, "t", plainName)})`),
  assumption.literals.length === 0
    ? "    (witness : Entity) : False := by"
    : `    (witness : Entity) (${assumption.id} : ${leanJoin(assumption.literals, "witness", plainName, "∧")}) : False := by`,
];

const caseSplit = (predicateIds: string[]): string => {
  const splits = predicateIds.map((id, index) => `by_cases p${index} : ${id} witness`);
  return `  ${[...splits, "simp_all"].join(" <;> ")}`;
};

const conflictTheorem = (name: string, rules: Rule[], assumption: Assumption): string[] => {
  const predicateIds = predicatesIn(rules, assumption);
  return [
    `-- ${commentText(assumption.description)}`,
    ...conflictHeader(name, predicateIds, rules, assumption),
    ...rules.map((rule) => `  have h_${rule.id} := ${rule.id} witness`),
    caseSplit(predicateIds),
    "",
  ];
};

const rulesOfConflict = (formalization: Formalization, conflict: Conflict): Rule[] =>
  formalization.rules.filter((rule) => conflict.ruleIds.includes(rule.id));

const modelDefinitions = (formalization: Formalization, model: Assignment[]): string[] =>
  formalization.predicates.flatMap((predicate) => {
    const indices = model.flatMap((assignment, index) => (assignment[predicate.id] ? [index] : []));
    const name = modelName(predicate.id);
    return [
      `def ${name} (t : Fin ${model.length}) : Prop := t.val ∈ ([${indices.join(", ")}] : List Nat)`,
      `instance (t : Fin ${model.length}) : Decidable (${name} t) := by unfold ${name}; infer_instance`,
    ];
  });

// One decide per conjunct: deciding the whole conjunction at once outgrows Lean's limit on the size
// of an instance search once there are many rules.
const proveEachConjunct = (count: number): string => {
  if (count === 1) return "  decide";
  const holes = Array.from({ length: count }, () => "?_");
  return `  refine ${balanced(holes, (left, right) => `⟨${left}, ${right}⟩`)} <;> decide`;
};

// Deciding a clause builds up to three instances per literal (the literal, its negation, its
// connective) and up to three for the clause (the quantifier, the implication, an empty side).
const INSTANCES_PER_LITERAL = 3;
const INSTANCES_PER_CLAUSE = 3;
const LEAN_DEFAULT_INSTANCE_SIZE = 128;

const literalCounts = (formalization: Formalization, analysis: Analysis): number[] => [
  ...formalization.rules.map((rule) => rule.when.length + rule.then.literals.length),
  ...analysis.assumptions.map((assumption) => assumption.literals.length),
];

const instanceSizeOption = (formalization: Formalization, analysis: Analysis): string => {
  const widest = literalCounts(formalization, analysis).reduce(
    (most, count) => Math.max(most, count),
    0,
  );
  const needed = INSTANCES_PER_LITERAL * widest + INSTANCES_PER_CLAUSE;
  const size = Math.max(LEAN_DEFAULT_INSTANCE_SIZE, needed);
  return `set_option synthInstance.maxSize ${size} in`;
};

const modelTheorem = (formalization: Formalization, analysis: Analysis, size: number): string[] => {
  const ruleClauses = formalization.rules.map(
    (rule) => `(∀ t : Fin ${size}, ${leanRuleBody(rule, "t", modelName)})`,
  );
  const assumptionClauses = analysis.assumptions.map(
    (assumption) => `(∃ t : Fin ${size}, ${leanJoin(assumption.literals, "t", modelName, "∧")})`,
  );
  const conjuncts = [...ruleClauses, ...assumptionClauses];
  return [
    instanceSizeOption(formalization, analysis),
    "theorem consistent :",
    `    ${balanced(conjuncts, (left, right) => `(${left} ∧\n    ${right})`)} := by`,
    proveEachConjunct(conjuncts.length),
    "",
  ];
};

const conflictSkip = (predicateCount: number, conflictIndex: number): LeanSkip | null =>
  predicateCount > MAX_LEAN_CASE_SPLITS
    ? {
        conflictIndex,
        reason: `述語が ${predicateCount} 個あり、Lean で場合分けする上限 ${MAX_LEAN_CASE_SPLITS} 個を超えています`,
      }
    : null;

const conflictSection = (
  formalization: Formalization,
  analysis: Analysis,
): Omit<LeanDocument, "source"> & { lines: string[] } => {
  const entries = analysis.conflicts.map((conflict, index) => {
    const rules = rulesOfConflict(formalization, conflict);
    const skip = conflictSkip(predicatesIn(rules, conflict.assumption).length, index);
    const name = `conflict_${index + 1}`;
    return { skip, name, lines: skip ? [] : conflictTheorem(name, rules, conflict.assumption) };
  });
  return {
    lines: entries.flatMap((entry) => entry.lines),
    theorems: entries.flatMap((entry): LeanTheorem[] =>
      entry.skip ? [] : [{ name: entry.name, kind: "conflict" }],
    ),
    skipped: entries.flatMap((entry) => (entry.skip ? [entry.skip] : [])),
  };
};

const printAxioms = (theorems: LeanTheorem[]): string[] =>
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
  const body = [
    ...modelDefinitions(formalization, analysis.model),
    "",
    ...modelTheorem(formalization, analysis, analysis.model.length),
  ];
  return {
    source: [...header, ...body, ...printAxioms(theorems), ""].join("\n"),
    theorems,
    skipped: [],
  };
};
