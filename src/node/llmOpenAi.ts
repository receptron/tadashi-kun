import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import {
  apiFailureMessage,
  RETRY_ADVICE,
  UNREADABLE_ANSWER_MESSAGE,
  type ApiFailure,
} from "../core/apiFailure.js";
import { parseWholeAnswer } from "../core/claudeOutput.js";
import {
  readOpenAiBaseUrl,
  UNREADABLE_BASE_URL_MESSAGE,
  type OpenAiBaseUrl,
} from "../core/openAiBaseUrl.js";
import { readOpenAiResponse } from "../core/openAiResponse.js";
import { sentences } from "../core/sentences.js";
import type { GenerateJson } from "./llm.js";
import { classifyOpenAiError } from "./openAiErrors.js";
import { sdkLoggerFor } from "./sdkLogger.js";
import { givenOrNone, openAiHeaders } from "../core/openAiHeaders.js";

export const DEFAULT_OPENAI_MODEL = "gpt-6.3-astra";
// Reasoning tokens count against this limit, so it is larger than the Claude one.
const MAX_OUTPUT_TOKENS = 64000;
const API_TIMEOUT_MS = 10 * 60 * 1000;
// Given to the SDK always: left out, it would read OPENAI_BASE_URL from process.env instead.
const OPENAI_BASE_URL = "https://api.openai.com/v1";
const FORMAT_NAME = "answer";
const TOO_SLOW_DETAIL = `${API_TIMEOUT_MS / 60000} 分たっても答えが届き終わりませんでした`;

const refusedMessage = (refusal: string): string =>
  sentences(`言語モデルが回答を断りました: ${refusal}`, RETRY_ADVICE);

const failedMessage = (reason: string): string =>
  sentences(`言語モデルが答えを作れませんでした（${reason}）`, RETRY_ADVICE);

const cutShortMessage = (reason: string): string =>
  sentences(`言語モデルの答えが途中で終わりました（${reason}）`, RETRY_ADVICE);

// Only a body that arrived and is not JSON is "unreadable"; one cut off in transit is a failed call.
const jsonOf = (body: string): unknown => {
  try {
    const parsed: unknown = JSON.parse(body);
    return parsed;
  } catch {
    return null;
  }
};

const answerText = (raw: unknown): string => {
  const reading = readOpenAiResponse(raw);
  if (reading.kind === "refused") throw new Error(refusedMessage(reading.refusal));
  if (reading.kind === "failed") throw new Error(failedMessage(reading.reason));
  if (reading.kind === "unfinished") throw new Error(cutShortMessage(reading.reason));
  if (reading.kind === "unreadable") throw new Error(UNREADABLE_ANSWER_MESSAGE);
  return reading.text;
};

type ReasoningSetting = { reasoning?: { effort: "high" } };
const HIGH_REASONING: ReasoningSetting = { reasoning: { effort: "high" } };

// A server reached through OPENAI_BASE_URL may not take OpenAI's reasoning setting.
const reasoningFor = (baseUrl: OpenAiBaseUrl): ReasoningSetting =>
  baseUrl.kind === "default" ? HIGH_REASONING : {};

// The SDK's own timeout ends once the headers arrive; this one also covers reading the body,
// which a server can keep open by sending a little at a time.
const request = async <Result>(
  model: string,
  send: (signal: AbortSignal) => Promise<Result>,
): Promise<Result> => {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), API_TIMEOUT_MS);
  try {
    return await send(deadline.signal);
  } catch (error) {
    const failure: ApiFailure = deadline.signal.aborted
      ? { kind: "connection", status: null, detail: TOO_SLOW_DETAIL }
      : classifyOpenAiError(error);
    throw new Error(apiFailureMessage(model, failure, "openai"), { cause: error });
  } finally {
    clearTimeout(timer);
  }
};

export type OpenAiOptions = {
  env: Record<string, string | undefined>;
  fetch?: typeof globalThis.fetch;
};

const NO_KEY_MESSAGE = "OPENAI_API_KEY が設定されていません。OpenAI の API キーを設定してください";

export const createOpenAiGenerator = (model: string, options: OpenAiOptions): GenerateJson => {
  const apiKey = (options.env.OPENAI_API_KEY ?? "").trim();
  if (apiKey.length === 0) throw new Error(NO_KEY_MESSAGE);
  const baseUrl = readOpenAiBaseUrl(options.env);
  if (baseUrl.kind === "unreadable") throw new Error(UNREADABLE_BASE_URL_MESSAGE);
  const ids = {
    organization: givenOrNone(options.env.OPENAI_ORG_ID),
    project: givenOrNone(options.env.OPENAI_PROJECT_ID),
  };
  const client = new OpenAI({
    apiKey,
    baseURL: baseUrl.kind === "given" ? baseUrl.url : OPENAI_BASE_URL,
    defaultHeaders: openAiHeaders(
      process.env.OPENAI_CUSTOM_HEADERS,
      options.env.OPENAI_CUSTOM_HEADERS,
      apiKey,
      ids,
    ),
    ...ids,
    timeout: API_TIMEOUT_MS,
    logger: sdkLoggerFor(options.env),
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  return async (schema, prompt) => {
    // The raw body: the SDK's own reading of it throws on a malformed answer before we can look.
    const body = await request(model, async (signal) => {
      const response = await client.responses
        .create(
          {
            model,
            instructions: prompt.system,
            input: prompt.user,
            max_output_tokens: MAX_OUTPUT_TOKENS,
            ...reasoningFor(baseUrl),
            text: { format: zodTextFormat(schema, FORMAT_NAME) },
          },
          { signal },
        )
        .asResponse();
      return await response.text();
    });
    // Parsed here rather than by the SDK, so a malformed answer is reported as one, not as a failed call.
    const answer = parseWholeAnswer(schema, answerText(jsonOf(body)));
    if (!answer.ok) throw new Error(UNREADABLE_ANSWER_MESSAGE);
    return answer.value;
  };
};
