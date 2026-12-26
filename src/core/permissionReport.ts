import { describeAssumption, describeLiteral, describeRule } from "./explain.js";
import type { PermissionClashes } from "./permissionClashes.js";
import type { Formalization } from "./schema.js";

const HEADING = "許可と禁止のぶつかり（--permissions。警告で、結果と終了値には数えません）:";

const NONE_FOUND = "  規則とぶつかる許可は見つかりませんでした。";
const UNDECIDED = "  調べきれなかったため、ぶつかりの有無は判断できません。";

const isComplete = (result: PermissionClashes): boolean =>
  result.unsearched === 0 && result.tooLarge === 0 && result.unvisited === 0;

const clashLines = (formalization: Formalization, result: PermissionClashes): string[] =>
  result.clashes.flatMap((clash, index) => [
    `  許可 ${index + 1}: ${clash.permission.article}（${clash.permission.id}）「${clash.permission.source}」`,
    `    場面（${describeAssumption(formalization, clash.assumption)}）では、この許可で認められたこと（${describeLiteral(formalization, clash.permission.permits)}）が、次の規則のためにできません。`,
    ...formalization.rules
      .filter((rule) => clash.ruleIds.includes(rule.id))
      .map((rule) => `    ${rule.article}（${rule.id}）: ${describeRule(formalization, rule)}`),
  ]);

const countLines = (result: PermissionClashes): string[] => [
  ...(result.unsearched === 0
    ? []
    : [`  場面が多いため、${result.unsearched} 個の場面は調べていません。`]),
  ...(result.tooLarge === 0
    ? []
    : [`  ${result.tooLarge} 個の場面は、調べきれる大きさを超えたため、調べきれていません。`]),
  ...(result.unvisited === 0
    ? []
    : [`  場面の候補が多いため、残りの延べ ${result.unvisited} 個の候補は見ていません。`]),
];

export const describePermissionClashes = (
  formalization: Formalization,
  result: PermissionClashes,
): string[] => [
  "",
  HEADING,
  ...(result.clashes.length > 0
    ? clashLines(formalization, result)
    : [isComplete(result) ? NONE_FOUND : UNDECIDED]),
  ...countLines(result),
];
