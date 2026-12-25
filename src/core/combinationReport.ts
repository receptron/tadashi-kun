import { describeAssumption, describeRule } from "./explain.js";
import type { Combinations } from "./ruleCombinations.js";
import type { Formalization } from "./schema.js";

const HEADING =
  "条件つきの規則を二つずつ組み合わせた場面（--pairs。警告で、結果と終了値には数えません）:";

const clashLines = (formalization: Formalization, combinations: Combinations): string[] =>
  combinations.clashes.flatMap((clash, index) => [
    `  組 ${index + 1}: ${clash.pair.join(" と ")} が同時に効く場面（${describeAssumption(formalization, clash.assumption)}）では、次の式は同時に成り立ちません。`,
    ...formalization.rules
      .filter((rule) => clash.ruleIds.includes(rule.id))
      .map((rule) => `    ${rule.article}（${rule.id}）: ${describeRule(formalization, rule)}`),
  ]);

const countLines = (combinations: Combinations): string[] => [
  ...(combinations.unsearched === 0
    ? []
    : [`  場面が多いため、ほかの ${combinations.unsearched} 個の場面は調べていません。`]),
  ...(combinations.tooLarge === 0
    ? []
    : [
        `  ${combinations.tooLarge} 個の場面は、調べきれる大きさを超えたため、調べきれていません。`,
      ]),
  ...(combinations.unexamined === 0
    ? []
    : [
        `  組が多いため、前提ごとに数えて、残りの延べ ${combinations.unexamined} 組は見ていません。`,
      ]),
];

export const describeCombinations = (
  formalization: Formalization,
  combinations: Combinations,
): string[] => [
  "",
  HEADING,
  ...(combinations.clashes.length === 0
    ? ["  同時に効くと矛盾する組は見つかりませんでした。"]
    : clashLines(formalization, combinations)),
  ...countLines(combinations),
];
