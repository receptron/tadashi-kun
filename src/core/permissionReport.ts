import { describeAssumption, describeLiteral, describeRule } from "./explain.js";
import type { PermissionClashes } from "./permissionClashes.js";
import type { Formalization, Unrepresented } from "./schema.js";

export const PERMISSIONS_HEADING =
  "許可と禁止のぶつかり（--permissions。警告で、結果と終了値には数えません）:";

// Only the scenes built from a permission's conditions and the rules that directly stop its act
// are searched, so "none" has to say so: a clash reached only through further rules can be missed.
const NONE_FOUND = [
  "  調べた場面では、規則とぶつかる許可は見つかりませんでした。",
  "  許可の条件と、許可された行いを直接妨げる規則の条件から場面を作って調べました。規則をたどった先の条件を加えて初めて許可が打ち消される場合は、見つからないことがあります。",
];
const UNDECIDED = "  調べきれなかったため、ぶつかりの有無は判断できません。";
// A permission with no scene the rules allow was never searched, so "none found" must not cover it.
const UNEXAMINED =
  "  次の許可は、調べられる場面がなかったため、ぶつかりを調べていません。許可が当てはまる場面で規則どうしがすでにぶつかっている、許可が当てはまる場面が前提にない、許可の条件や前提が許可された行いと両立しない、のどれかです。";

export const isCompleteSearch = (result: PermissionClashes): boolean =>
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

// Past the visit limit, permissions never reached would be listed too; the unvisited count covers them.
const unexaminedLines = (result: PermissionClashes): string[] =>
  result.unexamined.length === 0 || result.unvisited > 0
    ? []
    : [
        UNEXAMINED,
        ...result.unexamined.map(
          (permission) => `    ${permission.article}（${permission.id}）「${permission.source}」`,
        ),
      ];

export const describePermissionClashes = (
  formalization: Formalization,
  result: PermissionClashes,
): string[] => [
  "",
  PERMISSIONS_HEADING,
  ...(result.clashes.length > 0
    ? clashLines(formalization, result)
    : isCompleteSearch(result)
      ? result.examinedCount === 0 && result.unexamined.length > 0
        ? []
        : NONE_FOUND
      : [UNDECIDED]),
  ...unexaminedLines(result),
  ...countLines(result),
];

export const PERMISSION_NOTICES = {
  absent:
    "保存した答えのファイルに許可の情報がないため、許可と禁止のぶつかりは確かめきれていません。",
  stale:
    "保存した許可は、今の条文・答え・論理式と一致することを確かめられないため、使っていません。許可と禁止のぶつかりは確かめきれていません。",
  invalid: "保存した許可の情報に問題があるため、許可と禁止のぶつかりは確かめきれていません。",
  empty: "独立した許可は読み取られませんでした。",
  offline: "--no-llm のため、許可を新しく読み取っていません。",
  unmatched: "式を作ったときと同じ文章だと確かめられないため、許可を読み取っていません。",
  noDigest:
    "この答えのファイルは、元の文章の指紋を持たないか、今は使っていない形の指紋で保存されているため、許可を読み取れません。元の文章を指定して formalize で式を作り直してから、check --permissions を実行してください。",
  declined: "許可を読み取るための問い合わせは送りませんでした。",
  failed: "許可を最後まで読み取れなかったため、許可と禁止のぶつかりは確かめきれていません。",
  unfinished: "ふだんの検査が終わらなかったため、許可と禁止のぶつかりは調べていません。",
  allConflicting:
    "どの場面でも規則どうしがぶつかっているため、許可と禁止のぶつかりは調べられませんでした。",
  changed:
    "調べている間に答えのファイルが書き換えられたため、読み取った許可は保存していません（この手順ではファイルを入れ替えていません）。",
  refused:
    "答えのファイルを入れ替えられなかったため、読み取った許可は保存していません。ふだんの保存はそのままです。",
  unready:
    "答えのファイルが許可を書き足せる形ではないため、読み取った許可は保存していません。ふだんの保存はそのままです。",
  saveFailed:
    "答えのファイルが変わっていないことを確かめられなかったか、書き込めなかったため、読み取った許可は保存していません（この手順ではファイルを入れ替えていません）。",
  unusableBasis:
    "今の式の述語では、どんな許可を読み取っても使えないため、許可を読み取っていません。許可と禁止のぶつかりは確かめきれていません。",
  hint: "許可を読み取るには、元の文章を指定して check --permissions を実行してください。",
  unrepresented: "式に表せなかった次の許可は、ぶつかりの検査の対象外です。",
} as const;

export type PermissionNotice = keyof typeof PERMISSION_NOTICES;

export const permissionNoticeLines = (
  notices: PermissionNotice[],
  details: string[] = [],
): string[] => [
  "",
  PERMISSIONS_HEADING,
  ...notices.map((notice) => `  ${PERMISSION_NOTICES[notice]}`),
  ...details.map((detail) => `    ${detail}`),
];

const COUNT_LINES = {
  reused: (count: number) => `  保存した許可（${count} 個）を、そのまま使えます。`,
  saved: (count: number) => `  許可を ${count} 個読み取り、答えのファイルに保存しました。`,
  read: (count: number) => `  許可を ${count} 個読み取りました。`,
};

// With some set aside, the plain count would pass for every permission read, or say none was.
const MARKED_COUNT_LINES: typeof COUNT_LINES = {
  reused: (count: number) => `  保存した許可を、そのまま使えます（式に表せた許可は ${count} 個）。`,
  saved: (count: number) =>
    `  許可を読み取り、答えのファイルに保存しました（式に表せた許可は ${count} 個）。`,
  read: (count: number) => `  許可を読み取りました（式に表せた許可は ${count} 個）。`,
};

export const extractedCountLine = (
  count: number,
  kind: keyof typeof COUNT_LINES,
  marked = false,
): string => (marked ? MARKED_COUNT_LINES : COUNT_LINES)[kind](count);

// Said on every run that uses the reading, not only the one that made it: a check that looks clean
// must not read as covering permissions it never searched.
export const unrepresentedLines = (unrepresented: readonly Unrepresented[]): string[] =>
  unrepresented.length === 0
    ? []
    : [
        `  ${PERMISSION_NOTICES.unrepresented}`,
        ...unrepresented.flatMap((marked) => [
          `    ${marked.article}「${marked.source}」`,
          `      ${marked.reason}`,
        ]),
      ];
