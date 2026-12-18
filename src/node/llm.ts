import { spawn } from "node:child_process";
import { format } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { BackendName } from "../core/backend.js";
import { parseClaudeOutput } from "../core/claudeOutput.js";
import type { Prompt } from "../core/prompts.js";
import type { MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { apiFailureMessage, RETRY_ADVICE, UNREADABLE_ANSWER_MESSAGE } from "../core/apiFailure.js";
import { sentences } from "../core/sentences.js";
import { classifyApiError } from "./apiErrors.js";
import { runQuietly } from "./quietRun.js";
import { writeError } from "./terminalWrite.js";

const REFUSAL_MESSAGE = `言語モデルが回答を断りました。${RETRY_ADVICE}`;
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

const apiFailure = (model: string, error: unknown): Error =>
  new Error(apiFailureMessage(model, classifyApiError(error)), { cause: error });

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

// The SDK logs to the console by default, which would pass control characters to the terminal.
const logEscaped = (message: string, ...rest: unknown[]): void => {
  writeError(`${format(message, ...rest)}\n`);
};
const SDK_LOGGER = { error: logEscaped, warn: logEscaped, info: logEscaped, debug: logEscaped };

export const createApiGenerator = (model: string): GenerateJson => {
  const client = new Anthropic({ timeout: API_TIMEOUT_MS, logger: SDK_LOGGER });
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
