import { describeAssumption, describeLiteral, describeRule } from "./explain.js";
import type { PermissionClashes } from "./permissionClashes.js";
import type { Formalization } from "./schema.js";

const HEADING = "許可と禁止のぶつかり（--permissions。警告で、結果と終了値には数えません）:";

const clashLines = (formalization: Formalization, result: PermissionClashes): string[] =>
  result.clashes.flatMap((clash, index) => [
    `  許可 ${index + 1}: ${clash.permission.article}（${clash.permission.id}）「${clash.permission.source}」`,
    `    場面（${describeAssumption(formalization, clash.assumption)}）では、許された「${describeLiteral(formalization, clash.permission.permits)}」ことが、次の式のために成り立ちません。`,
    ...formalization.rules
      .filter((rule) => clash.ruleIds.includes(rule.id))
      .map((rule) => `    ${rule.article}（${rule.id}）: ${describeRule(formalization, rule)}`),
  ]);

const countLines = (result: PermissionClashes): string[] => [
  ...(result.unsearched === 0
    ? []
    : [`  場面が多いため、ほかの ${result.unsearched} 個の場面は調べていません。`]),
  ...(result.tooLarge === 0
    ? []
    : [`  ${result.tooLarge} 個の場面は、調べきれる大きさを超えたため、調べきれていません。`]),
];

export const describePermissionClashes = (
  formalization: Formalization,
  result: PermissionClashes,
): string[] => [
  "",
  HEADING,
  ...(result.clashes.length === 0
    ? ["  規則とぶつかる許可は見つかりませんでした。"]
    : clashLines(formalization, result)),
  ...countLines(result),
];
