import { buildPermissionPrompt, type PermissionPayload } from "./permissionExtraction.js";

const payloadLines = (payload: PermissionPayload): string[] => [
  `  対象: ${payload.entity}`,
  "  条文:",
  ...payload.articles.map((article) => `    ${article.number}. ${article.line}`),
  ...(payload.answers.length === 0 ? [] : ["  質問と答え:"]),
  ...payload.answers.map(
    (answer) =>
      `    ${answer.question} → ${answer.answer}${answer.articles.length === 0 ? "" : `（${answer.articles.join("・")}）`}`,
  ),
  "  述語:",
  ...payload.predicates.map((predicate) => `    ${predicate.id}: ${predicate.label}`),
  ...(payload.quantities === undefined ? [] : ["  量:"]),
  ...(payload.quantities ?? []).map(
    (quantity) => `    ${quantity.id}: ${quantity.label}（単位「${quantity.unit}」）`,
  ),
];

export const permissionChars = (payloads: readonly PermissionPayload[]): number =>
  payloads.reduce((sum, payload) => sum + buildPermissionPrompt(payload).user.length, 0);

// Made from the very payloads that are sent, so what is shown cannot differ from what goes out.
export const permissionConsentLines = (payloads: readonly PermissionPayload[]): string[] => [
  "次の内容を言語モデルに送り、条文と答えから、してもよい・しなくてもよいと書かれた許可を読み取ります。最後まで読み取れたときだけ答えのファイルに保存し、保存した許可が使える間は、次からは送らずに使います。",
  `問い合わせは ${payloads.length} 回の予定です（答えの形が合わないときは、聞き直すことがあります）。送る内容は、決まった指示を除いて合計約 ${permissionChars(payloads)} 文字です。`,
  ...payloads.flatMap((payload, index) => [`問い合わせ ${index + 1}:`, ...payloadLines(payload)]),
];
