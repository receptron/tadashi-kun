export type BackendName = "api" | "claude";

export type BackendRequest = "auto" | BackendName;

export type BackendChoice = { ok: true; backend: BackendName } | { ok: false; message: string };

const API_CREDENTIAL_VARIABLES = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

export const isBackendRequest = (value: string): value is BackendRequest =>
  value === "auto" || value === "api" || value === "claude";

export const hasApiCredential = (env: Record<string, string | undefined>): boolean =>
  API_CREDENTIAL_VARIABLES.some((name) => (env[name] ?? "").trim().length > 0);

export const chooseBackend = (
  request: BackendRequest,
  env: Record<string, string | undefined>,
  claudeAvailable: boolean,
): BackendChoice => {
  if (request === "api") return { ok: true, backend: "api" };
  if (request === "claude") {
    return claudeAvailable
      ? { ok: true, backend: "claude" }
      : {
          ok: false,
          message:
            "claude コマンドが見つかりません。Claude Code を入れるか --llm api を使ってください",
        };
  }
  if (hasApiCredential(env)) return { ok: true, backend: "api" };
  if (claudeAvailable) return { ok: true, backend: "claude" };
  return {
    ok: false,
    message:
      "言語モデルが使えません。ANTHROPIC_API_KEY か ANTHROPIC_AUTH_TOKEN を設定するか、Claude Code を入れてください（ant auth login で入ったなら --llm api を付けてください）",
  };
};

export const extractJsonText = (text: string): string | null => {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  return start >= 0 && end > start ? body.slice(start, end + 1) : null;
};
