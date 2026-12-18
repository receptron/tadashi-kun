import { sentences } from "./sentences.js";

export const RETRY_ADVICE = "もう一度実行してください";
export const CONNECTION_ADVICE =
  "インターネットへの接続を確かめてから、もう一度実行してください（tadashi-kun doctor --llm api で用意を確かめられます）";
export const UNREADABLE_ANSWER_MESSAGE = sentences(
  "言語モデルの答えを決まった形として読めませんでした",
  RETRY_ADVICE,
);

// What went wrong decides the one next step; a cause not listed here gets the neutral one.
export type ApiFailureKind =
  | "connection"
  | "no-credentials"
  | "auth"
  | "rate-limit"
  | "model-not-found"
  | "too-large"
  | "server"
  | "rejected"
  | "unreadable-answer"
  | "unknown";

export type ApiFailure = { kind: ApiFailureKind; status: number | null; detail: string };

const explanation = (failure: ApiFailure): string => {
  const reported =
    failure.status === null ? failure.detail : `（${failure.status}）: ${failure.detail}`;
  const explained: Partial<Record<ApiFailureKind, string>> = {
    connection: `API につながりませんでした: ${failure.detail}`,
    "no-credentials":
      "API の認証情報が見つかりません（`ant auth login` か ANTHROPIC_API_KEY で設定してください）",
    auth: "API の認証に失敗しました（`ant auth login` か ANTHROPIC_API_KEY を確認してください）",
    "rate-limit": "API の利用上限に達しました。少し待ってからやり直してください",
    unknown: `答えを受け取れませんでした: ${failure.detail}`,
  };
  return explained[failure.kind] ?? `API がエラーを返しました${reported}`;
};

const adviceFor = (kind: ApiFailureKind, model: string): string => {
  const advice: Partial<Record<ApiFailureKind, string>> = {
    connection: CONNECTION_ADVICE,
    "model-not-found": `${model} が使えるモデルかを確かめ、使えるモデルを --model で指定してから、もう一度実行してください`,
    "too-large":
      "長すぎる条文を短くするか、文章を分けて、新しい名前のファイルに保存してから試してください",
    server: "少し待ってから、もう一度実行してください",
    rejected: "上に出ている理由を確かめてください",
    unknown: "もう一度実行して、同じことが続くときは作った人に知らせてください",
  };
  return advice[kind] ?? "";
};

export const apiFailureMessage = (model: string, failure: ApiFailure): string => {
  if (failure.kind === "unreadable-answer") return UNREADABLE_ANSWER_MESSAGE;
  const failed = `Claude API（${model}）の呼び出しに失敗しました: ${explanation(failure)}`;
  return sentences(failed, adviceFor(failure.kind, model));
};
