import { comparisonsOf, quantitiesOf } from "./quantities.js";
import { quantityValues, type ComparisonOperator } from "./quantityIntervals.js";
import { valueWithUnit } from "./quantityText.js";
import type { Assumption, Comparison, Formalization, Literal, Predicate, Rule } from "./schema.js";
import type { Assignment } from "./search.js";
import type { Analysis, Conflict } from "./solve.js";

const SHOWN_OPERATORS: Record<ComparisonOperator, string> = {
  "<": "<",
  "<=": "≤",
  ">": ">",
  ">=": "≥",
  "=": "=",
  "!=": "≠",
};

const quantityLabel = (formalization: Formalization, quantityId: string): string =>
  quantitiesOf(formalization).find((quantity) => quantity.id === quantityId)?.label ?? quantityId;

const quantityUnit = (formalization: Formalization, quantityId: string): string =>
  quantitiesOf(formalization).find((quantity) => quantity.id === quantityId)?.unit ?? "";

export const comparisonFormula = (formalization: Formalization, comparison: Comparison): string =>
  `${quantityLabel(formalization, comparison.quantity)} ${SHOWN_OPERATORS[comparison.operator]} ${valueWithUnit(comparison.value, quantityUnit(formalization, comparison.quantity))}`;

// The formula beside the words, so a label that misstates its number can be seen.
const comparisonText = (formalization: Formalization, comparison: Comparison): string =>
  `（${comparisonFormula(formalization, comparison)}）`;

// The description as words, with the formula beside a compared one, for text sent to be read.
export const labelWithComparison = (formalization: Formalization, predicate: Predicate): string =>
  predicate.comparison === undefined
    ? predicate.label
    : `${predicate.label}${comparisonText(formalization, predicate.comparison)}`;

const labelOf = (formalization: Formalization, predicateId: string): string => {
  const predicate = formalization.predicates.find((candidate) => candidate.id === predicateId);
  if (predicate === undefined) return `「${predicateId}」`;
  return predicate.comparison === undefined
    ? `「${predicate.label}」`
    : `「${predicate.label}」${comparisonText(formalization, predicate.comparison)}`;
};

export const describeLiteral = (formalization: Formalization, literal: Literal): string => {
  const label = labelOf(formalization, literal.predicate);
  return literal.negated ? `${label}が成り立たない` : `${label}が成り立つ`;
};

const joinLiterals = (formalization: Formalization, literals: Literal[], joiner: string): string =>
  literals.map((literal) => describeLiteral(formalization, literal)).join(joiner);

const describeConclusion = (formalization: Formalization, rule: Rule): string => {
  const { kind, literals } = rule.then;
  if (literals.length === 0)
    return kind === "all" ? "何も求めない" : "そのような対象はあってはならない";
  return joinLiterals(formalization, literals, kind === "all" ? "、かつ" : "、または");
};

export const describeRule = (formalization: Formalization, rule: Rule): string => {
  const subject = `どの${formalization.entity}も`;
  const conclusion = describeConclusion(formalization, rule);
  if (rule.when.length === 0) return `${subject}、${conclusion}。`;
  return `${formalization.entity}について${joinLiterals(formalization, rule.when, "、かつ")}ならば、${conclusion}。`;
};

export const describeAssumption = (formalization: Formalization, assumption: Assumption): string =>
  assumption.literals.length === 0
    ? `${formalization.entity}が少なくとも一つある。`
    : `${joinLiterals(formalization, assumption.literals, "、かつ")}${formalization.entity}が、少なくとも一つある。`;

export const describeFormalization = (formalization: Formalization): string[] => [
  ...formalization.rules.map(
    (rule) => `[${rule.article} ${rule.id}] ${describeRule(formalization, rule)}`,
  ),
  ...formalization.assumptions.map(
    (assumption) => `[前提 ${assumption.id}] ${describeAssumption(formalization, assumption)}`,
  ),
];

const describeValues = (formalization: Formalization, assignment: Assignment): string[] => {
  const values = quantityValues(comparisonsOf(formalization), assignment) ?? {};
  return Object.entries(values).map(
    ([quantity, value]) =>
      `${quantityLabel(formalization, quantity)}は ${valueWithUnit(value, quantityUnit(formalization, quantity))}`,
  );
};

const describeAssignment = (formalization: Formalization, assignment: Assignment): string =>
  formalization.predicates
    .map((predicate) =>
      describeLiteral(formalization, {
        predicate: predicate.id,
        negated: !assignment[predicate.id],
      }),
    )
    .concat(describeValues(formalization, assignment))
    .join("、");

// Up to this many, the rules this set did not need are named; past it, only counted, so the set
// is not buried under them.
const NAMED_UNNEEDED_LIMIT = 5;

const ruleName = (rule: Rule): string => `${rule.article}（${rule.id}）`;

const describeUnneeded = (unneeded: Rule[]): string => {
  if (unneeded.length === 0) return "  この矛盾を示すには、式にした全部の規則が要ります。";
  if (unneeded.length > NAMED_UNNEEDED_LIMIT)
    return `  この矛盾を示すのに、ほかの ${unneeded.length} 個の規則は要りません。`;
  return `  この矛盾を示すのに、${unneeded.map(ruleName).join("・")}は要りません。`;
};

// One rule with the assumption is enough to rule the situation out; other rules may still clash with it.
export const isSingleRuleConflict = (conflict: Conflict): boolean => conflict.ruleIds.length === 1;

const conflictHeading = (conflict: Conflict, number: number): string => {
  const assumed = `前提「${conflict.assumption.description}」`;
  if (conflict.ruleIds.length === 0)
    return `矛盾 ${number}: ${assumed}は、それだけで成り立ちません（同じことが成り立ち、かつ成り立たないとしています）。`;
  return isSingleRuleConflict(conflict)
    ? `矛盾 ${number}: ${assumed}の場面は、次の式があるため、起こりえません。`
    : `矛盾 ${number}: ${assumed}のもとで、次の式は同時に成り立ちません。`;
};

const SINGLE_RULE_ADVICE =
  "  この矛盾は、この式と前提だけで生じます。この場面を規程で認めたいなら、前提・式・質問への答えが意図どおりかを確かめてください。意図して禁じているなら、この結果だけを理由に条文を直す必要はありません。";

const conflictFooter = (conflict: Conflict, unneeded: Rule[]): string[] => {
  if (conflict.ruleIds.length === 0) return [];
  return isSingleRuleConflict(conflict) ? [SINGLE_RULE_ADVICE] : [describeUnneeded(unneeded)];
};

const describeConflicts = (formalization: Formalization, analysis: Analysis): string[] =>
  analysis.conflicts.flatMap((conflict, index) => {
    const rules = formalization.rules.filter((rule) => conflict.ruleIds.includes(rule.id));
    const unneeded = formalization.rules.filter((rule) => !conflict.ruleIds.includes(rule.id));
    return [
      conflictHeading(conflict, index + 1),
      ...rules.map((rule) => `  ${ruleName(rule)}: ${describeRule(formalization, rule)}`),
      ...conflictFooter(conflict, unneeded),
    ];
  });

export const NO_RULES_MESSAGE =
  "式にした規則が一つもないので、矛盾を調べるものがありません。式にしなかった条文と、式に入れていないことを確かめてください。";

// Shown with every result, so a check from saved formulas still says what it did not look at.
export const describeLimitations = (formalization: Formalization): string[] =>
  formalization.limitations.length === 0
    ? []
    : [
        "",
        "式に入れていないこと（ここは調べていません）:",
        ...formalization.limitations.map((line) => `  - ${line}`),
      ];

export const describeAnalysis = (formalization: Formalization, analysis: Analysis): string[] => {
  if (analysis.conflicts.length > 0) return describeConflicts(formalization, analysis);
  if (formalization.rules.length === 0) return [NO_RULES_MESSAGE];
  return [
    "矛盾は見つかりませんでした。式にした規則と前提を全部同時に満たす例:",
    ...(analysis.model ?? []).map(
      (assignment, index) =>
        `  ${formalization.entity} ${index + 1}: ${describeAssignment(formalization, assignment)}`,
    ),
  ];
};
