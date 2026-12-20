import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { Response } from "openai/resources/responses/responses";
import { apiFailureMessage, RETRY_ADVICE, UNREADABLE_ANSWER_MESSAGE } from "../core/apiFailure.js";
import { parseAnswerText } from "../core/claudeOutput.js";
import { sentences } from "../core/sentences.js";
import type { GenerateJson } from "./llm.js";
import { classifyOpenAiError } from "./openAiErrors.js";
import { SDK_LOGGER } from "./sdkLogger.js";

export const DEFAULT_OPENAI_MODEL = "gpt-6.3-astra";
// Reasoning tokens count against this limit, so it is larger than the Claude one.
const MAX_OUTPUT_TOKENS = 64000;
const API_TIMEOUT_MS = 10 * 60 * 1000;
// Given to the SDK always: left out, it would read OPENAI_BASE_URL from process.env instead.
const OPENAI_BASE_URL = "https://api.openai.com/v1";
const FORMAT_NAME = "answer";

const refusalOf = (response: Response): string | null => {
  const refusals = response.output
    .flatMap((item) => (item.type === "message" ? item.content : []))
    .flatMap((part) => (part.type === "refusal" ? [part.refusal] : []));
  return refusals.length > 0 ? refusals.join(" ") : null;
};

const refusedMessage = (refusal: string): string =>
  sentences(`言語モデルが回答を断りました: ${refusal}`, RETRY_ADVICE);

const cutShortMessage = (reason: string): string =>
  sentences(`言語モデルの答えが途中で終わりました（${reason}）`, RETRY_ADVICE);

// The response and each message carry their own status; an answer is whole only when all say so.
const unfinishedReason = (response: Response): string | null => {
  if (response.status !== undefined && response.status !== "completed")
    return response.incomplete_details?.reason ?? response.status;
  const message = response.output.find(
    (item) => item.type === "message" && item.status !== "completed",
  );
  return message?.type === "message" ? message.status : null;
};

type ReasoningSetting = { reasoning?: { effort: "high" } };
const HIGH_REASONING: ReasoningSetting = { reasoning: { effort: "high" } };

// A server reached through OPENAI_BASE_URL may not take OpenAI's reasoning setting.
const reasoningFor = (env: Record<string, string | undefined>): ReasoningSetting =>
  (env.OPENAI_BASE_URL ?? "").trim().length > 0 ? {} : HIGH_REASONING;

const request = async <Result>(model: string, send: () => Promise<Result>): Promise<Result> => {
  try {
    return await send();
  } catch (error) {
    throw new Error(apiFailureMessage(model, classifyOpenAiError(error), "openai"), {
      cause: error,
    });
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
  const baseURL = (options.env.OPENAI_BASE_URL ?? "").trim();
  const client = new OpenAI({
    apiKey,
    baseURL: baseURL.length > 0 ? baseURL : OPENAI_BASE_URL,
    timeout: API_TIMEOUT_MS,
    logger: SDK_LOGGER,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  return async (schema, prompt) => {
    const response = await request(model, () =>
      client.responses.create({
        model,
        instructions: prompt.system,
        input: prompt.user,
        max_output_tokens: MAX_OUTPUT_TOKENS,
        ...reasoningFor(options.env),
        text: { format: zodTextFormat(schema, FORMAT_NAME) },
      }),
    );
    const refusal = refusalOf(response);
    if (refusal !== null) throw new Error(refusedMessage(refusal));
    const unfinished = unfinishedReason(response);
    if (unfinished !== null) throw new Error(cutShortMessage(unfinished));
    // Parsed here rather than by the SDK, so a malformed answer is reported as one, not as a failed call.
    const answer = parseAnswerText(schema, response.output_text);
    if (!answer.ok) throw new Error(UNREADABLE_ANSWER_MESSAGE);
    return answer.value;
  };
};
