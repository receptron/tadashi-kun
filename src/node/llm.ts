import { spawn } from "node:child_process";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { BackendName } from "../core/backend.js";
import { parseClaudeOutput } from "../core/claudeOutput.js";
import type { Prompt } from "../core/prompts.js";
import { runQuietly } from "./quietRun.js";

export const RETRY_ADVICE = "もう一度実行してください";
const REFUSAL_MESSAGE = `言語モデルが回答を断りました。${RETRY_ADVICE}`;
export const API_ADVICE =
  "認証情報とインターネットへの接続を確かめてから、もう一度実行してください（tadashi-kun doctor で用意を確かめられます）";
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

export const createApiGenerator = (model: string): GenerateJson => {
  const client = new Anthropic({ timeout: API_TIMEOUT_MS });
  return async (schema, prompt) => {
    try {
      const response = await client.beta.messages.parse({
        model,
        max_tokens: MAX_OUTPUT_TOKENS,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: prompt.system,
        messages: [{ role: "user", content: prompt.user }],
        output_config: { effort: "high", format: betaZodOutputFormat(schema) },
      });
      if (response.stop_reason === "refusal") throw new Error(REFUSAL_MESSAGE);
      if (response.parsed_output === null || response.parsed_output === undefined)
        throw new Error(`言語モデルの答えを決まった形として読めませんでした。${RETRY_ADVICE}`);
      return response.parsed_output;
    } catch (error) {
      throw new Error(
        `Claude API（${model}）の呼び出しに失敗しました: ${describeApiError(error)}。${API_ADVICE}`,
        {
          cause: error,
        },
      );
    }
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
    child.on("error", (error) =>
      reject(new Error(`claude コマンドを実行できませんでした: ${error.message}`)),
    );
    child.on("close", (code) =>
      code === 0
        ? resolve(stdout.join(""))
        : reject(
            new Error(
              `claude コマンドが終了値 ${code} で終わりました: ${stderr.join("").trim()}。${CLAUDE_CODE_ADVICE}`,
            ),
          ),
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
          `claude コマンドの答えを決まった形として読めませんでした: ${result.error}。${RETRY_ADVICE}`,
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
