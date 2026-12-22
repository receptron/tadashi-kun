import { sentences } from "./sentences.js";
import { urlsCutToOriginAndPath } from "./urlsInText.js";

export const RETRY_ADVICE = "もう一度実行してください";
export const CONNECTION_ADVICE =
  "接続先（ANTHROPIC_BASE_URL を設定しているときはその宛先）とインターネットへの接続を確かめてから、もう一度実行してください（tadashi-kun doctor --llm api で用意を確かめられます）";
export const OPENAI_CONNECTION_ADVICE =
  "接続先（OPENAI_BASE_URL を設定しているときはその宛先）とインターネットへの接続を確かめてから、もう一度実行してください（tadashi-kun doctor --llm openai で用意を確かめられます）";
export const UNREADABLE_ANSWER_MESSAGE = sentences(
  "言語モデルの答えを決まった形として読めませんでした",
  RETRY_ADVICE,
);

// Only causes known for certain get their own step; the API's own reason is always shown.
export type ApiFailureKind =
  | "connection"
  | "credentials"
  | "rate-limit"
  | "server"
  | "rejected"
  | "unreadable-answer"
  | "unknown";

export type ApiFailure = { kind: ApiFailureKind; status: number | null; detail: string };

export type ApiProvider = "anthropic" | "openai";

const HEADLINES: Record<Exclude<ApiFailureKind, "unreadable-answer">, string> = {
  connection: "API に届かないか、時間内に答えが返りませんでした",
  credentials: "API の認証情報を使えませんでした",
  "rate-limit": "API の利用上限に達しました",
  server: "API がエラーを返しました",
  rejected: "API がエラーを返しました",
  unknown: "答えを受け取れませんでした",
};

type AdvisedKind = Exclude<ApiFailureKind, "unreadable-answer">;

// Only these two steps name the provider's own credentials and address; the rest are shared.
const PROVIDER_ADVICE: Record<ApiProvider, Record<"connection" | "credentials", string>> = {
  anthropic: {
    connection: CONNECTION_ADVICE,
    credentials:
      "API の認証情報を用意し、すでに設定しているときはその設定を確かめてください（`ant auth login`、ANTHROPIC_API_KEY、ANTHROPIC_AUTH_TOKEN など）",
  },
  openai: {
    connection: OPENAI_CONNECTION_ADVICE,
    credentials:
      "OpenAI の API キー（OPENAI_API_KEY）を確かめてください（OPENAI_BASE_URL で別の接続先を使っているときは、その接続先のキーか）",
  },
};

const API_NAMES: Record<ApiProvider, string> = { anthropic: "Claude API", openai: "OpenAI API" };

const SHARED_ADVICE: Record<Exclude<AdvisedKind, "connection" | "credentials">, string> = {
  "rate-limit":
    "少し待ってからやり直してください（上の理由が月や契約の上限のときは、待っても直りません）",
  server: "少し待ってから、もう一度実行してください",
  rejected: "上に出ている理由を確かめてください",
  unknown:
    "上に出ている理由を確かめてから、もう一度実行してください（同じことが続くときは、作った人に知らせてください）",
};

const adviceFor = (kind: AdvisedKind, provider: ApiProvider): string =>
  kind === "connection" || kind === "credentials"
    ? PROVIDER_ADVICE[provider][kind]
    : SHARED_ADVICE[kind];

export const apiFailureMessage = (
  model: string,
  failure: ApiFailure,
  provider: ApiProvider = "anthropic",
): string => {
  if (failure.kind === "unreadable-answer") return UNREADABLE_ANSWER_MESSAGE;
  const status = failure.status === null ? "" : `（${failure.status}）`;
  // Cut here, where the server's words end, so the advice joined after them is not read as part of a URL.
  const detail = urlsCutToOriginAndPath(failure.detail);
  const failed = `${API_NAMES[provider]}（${model}）の呼び出しに失敗しました: ${HEADLINES[failure.kind]}${status}: ${detail}`;
  return sentences(failed, adviceFor(failure.kind, provider));
};
