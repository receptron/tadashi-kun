import { visibleText } from "./articleList.js";
import { renderedLine, type Article } from "./articles.js";
import { describeAnalysis } from "./explain.js";
import type { Prompt } from "./prompts.js";
import type { Change, Skipped } from "./rewrite.js";
import type { Formalization } from "./schema.js";
import type { Analysis } from "./solve.js";
import type { Answer } from "./state.js";

const REWRITE_SYSTEM = [
  "あなたは日本語の文章（社内規程・契約書・手順書など）の書き直しを手伝う校閲者です。",
  "入力は条文の一覧、書いた人が質問に答えた内容、見つかった矛盾です。",
  "直す条文ごとに、直したあとの文と、直した理由を返してください。",
  "",
  "直し方の決まり:",
  "- 答えがある条文は、答えの読み方が文面から一通りに決まるように直します。答えにないことは足しません。",
  "- 示された式が二つ以上の矛盾は、示された条文のどれかを直して解きます。どの条文の決まりを残し、どれを変えたかを理由に書いてください。ただし、書いた人の答えから、その前提の場面を意図して禁じていると読み取れるときは直しません。",
  "- 矛盾に示される式は、矛盾を示すのに足りる組の一つです。示された条文の中の別の決まりも含め、ほかの決まりが単独で、または組み合わさってその前提の場面を禁じているときは、その禁止を崩さないでください。禁止を保てないときは直しません。",
  "- 示された式が一つだけの矛盾（前提の場面がその式だけで起こりえないもの）は、意図して禁じていることがあります。書いた人の答えから、その場面を認める意図が読み取れるときだけ直します。",
  "- 答えにも矛盾にも関わらない条文は直しません。直すところがなければ changes を空にします。",
  "- 条文の文面にない条件や数（日数・金額など）を考えて足さないでください。",
  "- article には、条文の一覧の行頭にある番号を一字も変えずに入れます。after には番号を書かず、一行に収めます。",
  "- 一つの条文への直しは一つにまとめます。新しい条文（行）は足せません。",
].join("\n");

const answerLines = (answers: Answer[]): string =>
  answers.length === 0
    ? "（答えはありません）"
    : answers
        .map((answer) => `- [${answer.articles.join("・")}] ${answer.question} → ${answer.answer}`)
        .join("\n");

const NO_RULES_REASON = "式にした規則が一つもない";
const NO_RULES = `${NO_RULES_REASON}ので、矛盾は調べていません`;

const conflictLines = (formalization: Formalization, analysis: Analysis): string => {
  if (formalization.rules.length === 0) return `（${NO_RULES}）`;
  return analysis.conflicts.length === 0
    ? "（矛盾は見つかっていません）"
    : describeAnalysis(formalization, analysis).join("\n");
};

export const buildRewritePrompt = (
  articles: Article[],
  answers: Answer[],
  formalization: Formalization,
  analysis: Analysis,
): Prompt => ({
  system: REWRITE_SYSTEM,
  user: [
    "条文の一覧:",
    articles.map(renderedLine).join("\n"),
    "",
    "書いた人の答え:",
    answerLines(answers),
    "",
    "見つかった矛盾:",
    conflictLines(formalization, analysis),
  ].join("\n"),
});

export const changeLines = (changes: Change[]): string[] =>
  changes.flatMap((change) => [
    visibleText(change.article),
    `  もとの文: ${visibleText(change.before)}`,
    `  直した文: ${visibleText(change.after)}`,
    `  理由: ${visibleText(change.reason)}`,
  ]);

export const skippedLines = (skipped: Skipped[]): string[] =>
  skipped.map(
    (item) => `注意: ${visibleText(item.article)} への直しは入れませんでした（${item.why}）`,
  );

// Markdown and HTML would otherwise reshape the text, and a line break would end the row.
const MARKDOWN_SIGN = /[\\`*_[\]|~]/g;
const HTML_SIGN: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };
const cell = (text: string): string =>
  visibleText(text.replace(/\r\n|[\r\n\u2028\u2029]/g, " "))
    .replace(/[&<>]/g, (sign) => HTML_SIGN[sign] ?? sign)
    .replace(MARKDOWN_SIGN, (sign) => `\\${sign}`);

export const changeTable = (sourceName: string, rewriteName: string, changes: Change[]): string =>
  [
    `# 変更点（${cell(sourceName)} → ${cell(rewriteName)}）`,
    "",
    "| 条文 | もとの文 | 直した文 | 理由 |",
    "| --- | --- | --- | --- |",
    ...changes.map(
      (change) =>
        `| ${cell(change.article)} | ${cell(change.before)} | ${cell(change.after)} | ${cell(change.reason)} |`,
    ),
    "",
  ].join("\n");

// conflicts is null when no rule was formalized, as nothing was then checked for conflicts.
export type CheckCounts = { questions: number; conflicts: number | null };

export const checkCounts = (
  answers: readonly Answer[],
  formalization: Formalization,
  analysis: Analysis,
): CheckCounts => ({
  questions: answers.length,
  conflicts: formalization.rules.length === 0 ? null : analysis.conflicts.length,
});

const countLine = (counts: CheckCounts): string =>
  counts.conflicts === null
    ? `質問 ${counts.questions} 個、矛盾は調べていません（${NO_RULES_REASON}）`
    : `質問 ${counts.questions} 個、矛盾 ${counts.conflicts} 件`;

export const comparisonLines = (before: CheckCounts, after: CheckCounts | null): string[] => [
  "",
  "書き直す前と後:",
  `  もとの文章: ${countLine(before)}`,
  `  書き直し案: ${after === null ? "調べ終えていないので、比べられません" : countLine(after)}`,
];
