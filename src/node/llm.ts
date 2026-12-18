import { spawn } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { BackendName } from "../core/backend.js";
import { parseClaudeOutput } from "../core/claudeOutput.js";
import type { Prompt } from "../core/prompts.js";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { sentences } from "../core/sentences.js";
import { runQuietly } from "./quietRun.js";

export const RETRY_ADVICE = "もう一度実行してください";
const REFUSAL_MESSAGE = `言語モデルが回答を断りました。${RETRY_ADVICE}`;
export const API_ADVICE =
  "認証情報とインターネットへの接続を確かめてから、もう一度実行してください（tadashi-kun doctor --llm api で用意を確かめられます）";

const detailOf = (stderr: string[]): string => {
  const text = stderr.join("").trim();
  return text.length > 0 ? `: ${text}` : "";
};
export const CLAUDE_CODE_ADVICE =
  "Claude Code が使える状態か（ログインしているかなど）を確かめてから、もう一度実行してください";

export const DEFAULT_MODEL = "claude-opus-5-5";
const MAX_OUTPUT_TOKENS = 16000;
const API_TIMEOUT_MS = 10 * 60 * 1000;
const CLAUDE_TIMEOUT_MS = 10 * 60 * 1000;
const IS_WINDOWS = process.platform === "win32";

export type GenerateJson = <Schema extends z.ZodType>(
  schema: Schema,
  prompt: Prompt,
) => Promise<z.infer<Schema>>;

const describeApiError = (error: unknown): string => {
  if (error instanceof Anthropic.AuthenticationError)
    return "API の認証に失敗しました（`ant auth login` か ANTHROPIC_API_KEY を確認してください）";
  if (error instanceof Anthropic.RateLimitError)
    return "API の利用上限に達しました。少し待ってからやり直してください";
  if (error instanceof Anthropic.APIError)
    return `API がエラーを返しました（${error.status}）: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
};

const MODEL_ADVICE =
  "モデルの名前（--model に指定したもの）を確かめてから、もう一度実行してください";
const UNREADABLE_ANSWER_MESSAGE = sentences(
  "言語モデルの答えを決まった形として読めませんでした",
  RETRY_ADVICE,
);

// One next step per cause: credentials and rate limits already carry theirs.
const adviceFor = (error: unknown): string => {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.RateLimitError)
    return "";
  return error instanceof Anthropic.NotFoundError ? MODEL_ADVICE : API_ADVICE;
};

// The SDK parses the answer before returning it, so an unreadable answer arrives as a non-API error.
const apiFailure = (model: string, error: unknown): Error => {
  if (error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError))
    return new Error(UNREADABLE_ANSWER_MESSAGE, { cause: error });
  const failed = `Claude API（${model}）の呼び出しに失敗しました: ${describeApiError(error)}`;
  return new Error(sentences(failed, adviceFor(error)), { cause: error });
};

const explainingFailure = async <Result>(
  model: string,
  request: () => Promise<Result>,
): Promise<Result> => {
  try {
    return await request();
  } catch (error) {
    throw apiFailure(model, error);
  }
};

const parseRequest = <Schema extends z.ZodType>(model: string, schema: Schema, prompt: Prompt) =>
  ({
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: prompt.system,
    messages: [{ role: "user", content: prompt.user }],
    output_config: { effort: "high", format: betaZodOutputFormat(schema) },
  }) satisfies MessageCreateParamsNonStreaming;

export const createApiGenerator = (model: string): GenerateJson => {
  const client = new Anthropic({ timeout: API_TIMEOUT_MS });
  return async (schema, prompt) => {
    const response = await explainingFailure(model, () =>
      client.beta.messages.parse(parseRequest(model, schema, prompt)),
    );
    if (response.stop_reason === "refusal") throw new Error(REFUSAL_MESSAGE);
    if (response.parsed_output === null || response.parsed_output === undefined)
      throw new Error(UNREADABLE_ANSWER_MESSAGE);
    return response.parsed_output;
  };
};

const claudePrompt = (schema: z.ZodType, prompt: Prompt, previousError: string | null): string =>
  [
    prompt.system,
    "",
    prompt.user,
    "",
    "## 返し方",
    "次の JSON スキーマに合う JSON だけを返してください。説明の文やコードの囲みは要りません。",
    JSON.stringify(z.toJSONSchema(schema)),
    ...(previousError
      ? [
          "",
          `前回の答えは次の理由で受け付けられませんでした。直して返してください: ${previousError}`,
        ]
      : []),
  ].join("\n");

const claudeFailure = (what: string): Error =>
  new Error(sentences(`claude コマンド${what}`, CLAUDE_CODE_ADVICE));

const runClaude = (input: string, model: string | null): Promise<string> =>
  new Promise((resolve, reject) => {
    const args = ["-p", "--output-format", "json", ...(model ? ["--model", model] : [])];
    const child = spawn("claude", args, {
      shell: IS_WINDOWS,
      signal: AbortSignal.timeout(CLAUDE_TIMEOUT_MS),
    });
    const stdout: string[] = [];
    const stderr: string[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk.toString("utf8")));
    child.on("error", (error) => reject(claudeFailure(`を実行できませんでした: ${error.message}`)));
    child.on("close", (code) =>
      code === 0
        ? resolve(stdout.join(""))
        : reject(claudeFailure(`が終了値 ${code} で終わりました${detailOf(stderr)}`)),
    );
    child.stdin.end(input);
  });

const MAX_CLAUDE_ATTEMPTS = 2;

export const createClaudeGenerator =
  (model: string | null): GenerateJson =>
  async (schema, prompt) => {
    const attempt = async (
      remaining: number,
      previousError: string | null,
    ): Promise<z.infer<typeof schema>> => {
      const stdout = await runClaude(claudePrompt(schema, prompt, previousError), model);
      const result = parseClaudeOutput(schema, stdout);
      if (result.ok) return result.value;
      if (remaining <= 1)
        throw new Error(
          sentences(
            `claude コマンドの答えを決まった形として読めませんでした: ${result.error}`,
            RETRY_ADVICE,
          ),
        );
      return attempt(remaining - 1, result.error);
    };
    return attempt(MAX_CLAUDE_ATTEMPTS, null);
  };

// A claude that does not answer --version in this time is treated as missing.
const CLAUDE_VERSION_TIMEOUT_MS = 30 * 1000;

export const isClaudeAvailable = (timeout_ms = CLAUDE_VERSION_TIMEOUT_MS): boolean =>
  runQuietly("claude", ["--version"], { shell: IS_WINDOWS, timeout_ms, keepOutput: false }).ok;

export const createGenerator = (backend: BackendName, model: string | null): GenerateJson =>
  backend === "api" ? createApiGenerator(model ?? DEFAULT_MODEL) : createClaudeGenerator(model);
