import assert from "node:assert/strict";
import { splitArticles } from "../src/core/articles.js";
import { mergePermissionReplies } from "../src/core/permissionExtraction.js";
import { PERMISSIONS_HEADING } from "../src/core/permissionReport.js";
import type { ComparisonOperator } from "../src/core/quantityIntervals.js";
import { savedPermissions } from "../src/core/savedPermissions.js";
import type { Formalization, Literal, Quantity } from "../src/core/schema.js";
import { analyze } from "../src/core/solve.js";
import type { State } from "../src/core/state.js";
import { lit, rule } from "./helpers.js";
import { fullReply, writtenBlock, type WrittenReply } from "./permissionReplies.js";
import { mayWorkRemotely, run, stateOf, TEXT, withBlock } from "./permissionsStepFakes.js";
import { compared, comparedFormalization } from "./quantityHelpers.js";

export const BAN_FROM_YEN = 50000;
export const FROM = "FareFrom";
// 第1条: no remote work on a trip costing BAN_FROM_YEN or more.
export const banned = comparedFormalization(
  ["Remote"],
  [compared(FROM, ">=", BAN_FROM_YEN)],
  [{ ...rule("rule1", [lit(FROM)], "all", [lit("Remote", true)]), article: "第1条" }],
);
export const FARE: Quantity = { id: "Fare", label: "交通費", unit: "円" };
export const DAYS: Quantity = { id: "Days", label: "出発までの日数", unit: "日" };

export const declaring = (
  predicates: WrittenReply["predicates"],
  when: Literal[],
  quantities: Quantity[] = [],
): WrittenReply => ({ predicates, quantities, permissions: [{ ...mayWorkRemotely, when }] });

export const smallFare = (operator: ComparisonOperator, value: number, quantity = "Fare") => ({
  id: "Small",
  label: `${quantity} ${operator} ${value}`,
  comparison: { quantity, operator, value },
});

export const reportOf = async (formalization: Formalization, reply: WrittenReply) => {
  const result = await run(
    "check",
    stateOf({ formalization }),
    { analysis: analyze(formalization) },
    { replies: [reply] },
  );
  return { ...result, report: result.lines.slice(result.lines.indexOf(PERMISSIONS_HEADING)) };
};

const NONE_FOUND = "  調べた場面では、規則とぶつかる許可は見つかりませんでした。";
const UNEXAMINED_START = "  次の許可は、調べられる場面がなかったため";

// "none" only for a finished search of every permission: a set-aside, undecided or unexamined one
// is neither.
export const searched = (
  report: readonly string[],
): "clash" | "none" | "unexamined" | "unsettled" => {
  if (report.some((line) => /^ {2}許可 \d+: .*（permission1）/u.test(line))) return "clash";
  if (report.some((line) => line.startsWith(UNEXAMINED_START))) return "unexamined";
  const finished =
    report.includes(NONE_FOUND) && !report.some((line) => line.includes("式に表せなかった"));
  return finished ? "none" : "unsettled";
};

export const ARTICLES = splitArticles(TEXT);
export const SECTIONS = [ARTICLES.slice(0, 1), ARTICLES.slice(1)];

export const refusedAtMerge = (replies: WrittenReply[], says: string, sections = [ARTICLES]) => {
  const merged = mergePermissionReplies(banned, sections, replies.map(fullReply));
  assert.ok(
    !merged.ok && merged.problems.some((problem) => problem.includes(says)),
    JSON.stringify(merged),
  );
};

export const loadedFrom = (state: State) =>
  savedPermissions(state.permissions, {
    sourceDigest: state.sourceDigest,
    formalization: state.formalization ?? banned,
    answers: state.answers,
  });

export const savedState = (reply: WrittenReply): State =>
  withBlock(stateOf({ formalization: banned }), writtenBlock(reply));

export const refusedOnLoad = (reply: WrittenReply, says: string) => {
  const found = loadedFrom(savedState(reply));
  assert.ok(
    found.kind === "invalid" && found.problems.some((problem) => problem.includes(says)),
    JSON.stringify(found),
  );
};
