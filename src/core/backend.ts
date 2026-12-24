export type BackendName = "api" | "claude" | "openai" | "codex";

export type BackendRequest = "auto" | BackendName;

export type BackendChoice = { ok: true; backend: BackendName } | { ok: false; message: string };

// Whether a command answers; asked only when the choice depends on it, since asking runs it.
export type CommandCheck = (command: "claude" | "codex") => boolean;

// Callers written before Codex was added pass whether claude answers.
const asCommandCheck = (commands: CommandCheck | boolean): CommandCheck =>
  typeof commands === "boolean" ? (command) => command === "claude" && commands : commands;

// Command names go through a shell on Windows, so only characters no shell treats specially.
const SAFE_MODEL_NAME = /^[A-Za-z0-9._:/@[\]-]+$/;

export const isSafeModelName = (name: string): boolean => SAFE_MODEL_NAME.test(name);

export const UNSAFE_MODEL_NAME =
  "--model の名前に使えない文字があります。英数字と . _ : / @ [ ] - だけを使ってください";

const API_CREDENTIAL_VARIABLES = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];
const OPENAI_CREDENTIAL_VARIABLES = ["OPENAI_API_KEY"];

const BACKEND_REQUESTS: readonly string[] = ["auto", "api", "claude", "openai", "codex"];

export const isBackendRequest = (value: string): value is BackendRequest =>
  BACKEND_REQUESTS.includes(value);

const hasAny = (env: Record<string, string | undefined>, names: string[]): boolean =>
  names.some((name) => (env[name] ?? "").trim().length > 0);

export const hasApiCredential = (env: Record<string, string | undefined>): boolean =>
  hasAny(env, API_CREDENTIAL_VARIABLES);

export const hasOpenAiCredential = (env: Record<string, string | undefined>): boolean =>
  hasAny(env, OPENAI_CREDENTIAL_VARIABLES);

const MISSING_COMMAND: Record<"claude" | "codex", string> = {
  claude: "claude コマンドが見つかりません。Claude Code を入れるか --llm api を使ってください",
  codex: "codex コマンドが見つかりません。Codex を入れるか --llm openai を使ってください",
};

const NOTHING_FOUND =
  "言語モデルが使えません。ANTHROPIC_API_KEY か ANTHROPIC_AUTH_TOKEN を設定するか、Claude Code を入れてください（ant auth login で入ったなら --llm api を付けてください）。OpenAI を使うなら、OPENAI_API_KEY を設定するか、Codex を入れてください";

// Unlike the Anthropic SDK, the OpenAI one has no other place to find a key, so asking ends here.
const NO_OPENAI_KEY =
  "OPENAI_API_KEY が設定されていません。OpenAI の API キーを設定してください（OPENAI_BASE_URL で別の接続先を使うときも、その接続先が受け付けるキーを設定してください）";

const commandChoice = (command: "claude" | "codex", commands: CommandCheck): BackendChoice =>
  commands(command)
    ? { ok: true, backend: command }
    : { ok: false, message: MISSING_COMMAND[command] };

// Claude comes first so that what auto chose before OpenAI was added stays what it chooses.
const automaticChoice = (
  env: Record<string, string | undefined>,
  commands: CommandCheck,
): BackendChoice => {
  if (hasApiCredential(env)) return { ok: true, backend: "api" };
  if (commands("claude")) return { ok: true, backend: "claude" };
  if (hasOpenAiCredential(env)) return { ok: true, backend: "openai" };
  if (commands("codex")) return { ok: true, backend: "codex" };
  return { ok: false, message: NOTHING_FOUND };
};

export const chooseBackend = (
  request: BackendRequest,
  env: Record<string, string | undefined>,
  commandsOrClaude: CommandCheck | boolean,
): BackendChoice => {
  const commands = asCommandCheck(commandsOrClaude);
  if (request === "api") return { ok: true, backend: "api" };
  if (request === "openai")
    return hasOpenAiCredential(env)
      ? { ok: true, backend: "openai" }
      : { ok: false, message: NO_OPENAI_KEY };
  if (request === "claude" || request === "codex") return commandChoice(request, commands);
  return automaticChoice(env, commands);
};

const LINE_FENCE_OPEN = /^```(?:json)?$/;
const LINE_FENCE_CLOSE = /^```$/;
const INLINE_FENCE = /```(?:json)?\s*([\s\S]*?)```/;

const parsesAsJson = (text: string): boolean => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};

const outermostObject = (body: string): string | null => {
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  return start >= 0 && end > start ? body.slice(start, end + 1) : null;
};

// Fences on lines of their own, so backticks quoted inside the answer do not end it.
const lineFencedBody = (text: string): string | null => {
  const lines = text.split("\n").map((line) => line.trim());
  const open = lines.findIndex((line) => LINE_FENCE_OPEN.test(line));
  const closeFromEnd = [...lines].reverse().findIndex((line) => LINE_FENCE_CLOSE.test(line));
  const close = closeFromEnd < 0 ? -1 : lines.length - 1 - closeFromEnd;
  return open >= 0 && close > open
    ? text
        .split("\n")
        .slice(open + 1, close)
        .join("\n")
    : null;
};

const inlineFencedBody = (text: string): string => INLINE_FENCE.exec(text)?.[1] ?? text;

// The first reading that is JSON wins; when none is, the inline-fence reading is kept so the
// error still names what was cut out.
export const extractJsonText = (text: string): string | null => {
  const lineFenced = lineFencedBody(text);
  const candidates = [
    lineFenced === null ? null : outermostObject(lineFenced),
    outermostObject(inlineFencedBody(text)),
    outermostObject(text),
  ];
  const parsed = candidates.find((candidate) => candidate !== null && parsesAsJson(candidate));
  return parsed ?? outermostObject(inlineFencedBody(text));
};
