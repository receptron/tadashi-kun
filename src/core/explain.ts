import type { Assumption, Formalization, Literal, Rule } from "./schema.js";
import type { Assignment } from "./search.js";
import type { Analysis } from "./solve.js";

const labelOf = (formalization: Formalization, predicateId: string): string =>
  formalization.predicates.find((predicate) => predicate.id === predicateId)?.label ?? predicateId;

export const describeLiteral = (formalization: Formalization, literal: Literal): string => {
  const label = `「${labelOf(formalization, literal.predicate)}」`;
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

const describeAssignment = (formalization: Formalization, assignment: Assignment): string =>
  formalization.predicates
    .map((predicate) =>
      describeLiteral(formalization, {
        predicate: predicate.id,
        negated: !assignment[predicate.id],
      }),
    )
    .join("、");

const describeConflicts = (formalization: Formalization, analysis: Analysis): string[] =>
  analysis.conflicts.flatMap((conflict, index) => {
    const rules = formalization.rules.filter((rule) => conflict.ruleIds.includes(rule.id));
    const unused = formalization.rules.filter((rule) => !conflict.ruleIds.includes(rule.id));
    return [
      `矛盾 ${index + 1}: 前提「${conflict.assumption.description}」のもとで、次の条文は同時に成り立ちません。`,
      ...rules.map(
        (rule) => `  ${rule.article}（${rule.id}）: ${describeRule(formalization, rule)}`,
      ),
      unused.length > 0
        ? `  この矛盾を示すのに、${unused.map((rule) => `${rule.article}（${rule.id}）`).join("・")}は要りません。`
        : "  この矛盾を示すには、式にした全部の規則が要ります。",
    ];
  });

export const NO_RULES_MESSAGE =
  "式にした規則が一つもないので、矛盾を調べるものがありません。式にしなかった条文と、式に入れていないことを確かめてください。";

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
