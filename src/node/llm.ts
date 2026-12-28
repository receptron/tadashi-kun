import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { isSafeModelName, UNSAFE_MODEL_NAME, type BackendName } from "../core/backend.js";
import { claudeArgs, rejectsJsonSchemaOption } from "../core/claudeCommand.js";
import { claudeJsonSchema } from "../core/claudeJsonSchema.js";
import {
  parseClaudeOutput,
  parseClaudeStructuredOutput,
  type ParseResult,
} from "../core/claudeOutput.js";
import type { Prompt } from "../core/prompts.js";
import type {
  BetaContentBlock,
  BetaTextBlock,
  MessageCreateParamsNonStreaming,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { apiFailureMessage, RETRY_ADVICE, UNREADABLE_ANSWER_MESSAGE } from "../core/apiFailure.js";
import { isGatedAnswer } from "../core/answerText.js";
import { answerTextProblem } from "../core/savedJson.js";
import { sentences } from "../core/sentences.js";
import { classifyApiError } from "./apiErrors.js";
import { commandFailureText } from "../core/commandFailure.js";
import { runCommand } from "./commandRun.js";
import { runQuietly } from "./quietRun.js";
import { sdkLoggerFor } from "./sdkLogger.js";
import { answerWithRetry, commandPrompt } from "./commandAnswer.js";
import { createCodexGenerator } from "./llmCodex.js";
import { createOpenAiGenerator, DEFAULT_OPENAI_MODEL } from "./llmOpenAi.js";

const REFUSAL_MESSAGE = `言語モデルが回答を断りました。${RETRY_ADVICE}`;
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

// The library reads the first text block; its text is judged too, as JSON.parse loses what it hides.
const firstAnswerText = (content: readonly BetaContentBlock[]): string =>
  content.find((block): block is BetaTextBlock => block.type === "text")?.text ?? "";

export const createApiGenerator = (
  model: string,
  fetch?: typeof globalThis.fetch,
): GenerateJson => {
  const client = new Anthropic({
    timeout: API_TIMEOUT_MS,
    logger: sdkLoggerFor(process.env),
    ...(fetch === undefined ? {} : { fetch }),
  });
  return async (schema, prompt) => {
    const response = await explainingFailure(model, () =>
      client.beta.messages.parse(parseRequest(model, schema, prompt)),
    );
    if (response.stop_reason === "refusal") throw new Error(REFUSAL_MESSAGE);
    const answer = response.parsed_output;
    if (answer === null || answer === undefined) throw new Error(UNREADABLE_ANSWER_MESSAGE);
    if (isGatedAnswer(schema) && answerTextProblem(firstAnswerText(response.content)) !== undefined)
      throw new Error(UNREADABLE_ANSWER_MESSAGE);
    return answer;
  };
};

const claudeFailure = (what: string): Error =>
  new Error(sentences(`claude コマンド${what}`, CLAUDE_CODE_ADVICE));

const runClaude = (input: string, model: string | null, jsonSchema: string | null) =>
  runCommand({
    command: "claude",
    args: claudeArgs(model, jsonSchema),
    input,
    shell: IS_WINDOWS,
    timeout_ms: CLAUDE_TIMEOUT_MS,
  });

type ClaudeReply = { structured: boolean; stdout: string };

type ClaudeMode = { structured: boolean };

const askClaude = async (
  input: string,
  model: string | null,
  schema: z.ZodType,
  mode: ClaudeMode,
): Promise<ClaudeReply> => {
  if (mode.structured) {
    const outcome = await runClaude(input, model, JSON.stringify(claudeJsonSchema(schema)));
    if (outcome.ok) return { structured: true, stdout: outcome.stdout };
    if (!rejectsJsonSchemaOption(outcome.failure))
      throw claudeFailure(commandFailureText(outcome.failure));
    mode.structured = false;
  }
  const outcome = await runClaude(input, model, null);
  if (!outcome.ok) throw claudeFailure(commandFailureText(outcome.failure));
  return { structured: false, stdout: outcome.stdout };
};

const readClaudeReply = <Schema extends z.ZodType>(
  schema: Schema,
  reply: ClaudeReply,
): ParseResult<z.infer<Schema>> => {
  if (!reply.structured) return parseClaudeOutput(schema, reply.stdout);
  const reading = parseClaudeStructuredOutput(schema, reply.stdout);
  if ("refused" in reading) throw claudeFailure(refusalText(reading.refused));
  return reading;
};

const refusalText = (detail: string): string =>
  detail.length > 0 ? `が答えを返しませんでした: ${detail}` : "が答えを返しませんでした";

export const createClaudeGenerator = (model: string | null): GenerateJson => {
  // On Windows the command goes through cmd.exe, where JSON in an argument is not passed safely.
  const mode: ClaudeMode = { structured: !IS_WINDOWS };
  return async (schema, prompt) =>
    answerWithRetry(
      async (retryHint) =>
        readClaudeReply(
          schema,
          await askClaude(commandPrompt(schema, prompt, retryHint), model, schema, mode),
        ),
      (error) =>
        new Error(
          sentences(
            `claude コマンドの答えを決まった形として読めませんでした: ${error}`,
            RETRY_ADVICE,
          ),
        ),
    );
};

// A claude that does not answer --version in this time is treated as missing.
const CLAUDE_VERSION_TIMEOUT_MS = 30 * 1000;

export const isCommandAvailable = (
  command: "claude" | "codex",
  timeout_ms = CLAUDE_VERSION_TIMEOUT_MS,
): boolean =>
  runQuietly(command, ["--version"], { shell: IS_WINDOWS, timeout_ms, keepOutput: false }).ok;

export const isClaudeAvailable = (timeout_ms = CLAUDE_VERSION_TIMEOUT_MS): boolean =>
  isCommandAvailable("claude", timeout_ms);

const GENERATORS: Record<
  BackendName,
  (model: string | null, env: Record<string, string | undefined>) => GenerateJson
> = {
  api: (model) => createApiGenerator(model ?? DEFAULT_MODEL),
  claude: (model) => createClaudeGenerator(model),
  openai: (model, env) => createOpenAiGenerator(model ?? DEFAULT_OPENAI_MODEL, { env }),
  codex: (model) => createCodexGenerator(model),
};

export const createGenerator = (
  backend: BackendName,
  model: string | null,
  env: Record<string, string | undefined> = process.env,
): GenerateJson => {
  if (model !== null && !isSafeModelName(model)) throw new Error(UNSAFE_MODEL_NAME);
  return GENERATORS[backend](model, env);
};
