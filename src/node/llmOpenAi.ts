import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { Response } from "openai/resources/responses/responses";
import { apiFailureMessage, RETRY_ADVICE, UNREADABLE_ANSWER_MESSAGE } from "../core/apiFailure.js";
import { sentences } from "../core/sentences.js";
import type { GenerateJson } from "./llm.js";
import { classifyOpenAiError } from "./openAiErrors.js";
import { SDK_LOGGER } from "./sdkLogger.js";

export const DEFAULT_OPENAI_MODEL = "gpt-6.3-astra";
// Reasoning tokens count against this limit, so it is larger than the Claude one.
const MAX_OUTPUT_TOKENS = 64000;
const API_TIMEOUT_MS = 10 * 60 * 1000;
const FORMAT_NAME = "answer";

const refusalOf = (response: Response): string | null => {
  const refusals = response.output
    .flatMap((item) => (item.type === "message" ? item.content : []))
    .flatMap((part) => (part.type === "refusal" ? [part.refusal] : []));
  return refusals.length > 0 ? refusals.join(" ") : null;
};

const refusedMessage = (refusal: string): string =>
  sentences(`言語モデルが回答を断りました: ${refusal}`, RETRY_ADVICE);

const cutShortMessage = (response: Response): string =>
  sentences(
    `言語モデルの答えが途中で終わりました（${response.incomplete_details?.reason ?? response.status ?? "理由不明"}）`,
    RETRY_ADVICE,
  );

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

export const createOpenAiGenerator = (model: string, options: OpenAiOptions): GenerateJson => {
  const baseURL = (options.env.OPENAI_BASE_URL ?? "").trim();
  const client = new OpenAI({
    apiKey: options.env.OPENAI_API_KEY,
    ...(baseURL.length > 0 ? { baseURL } : {}),
    timeout: API_TIMEOUT_MS,
    logger: SDK_LOGGER,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });
  return async (schema, prompt) => {
    const response = await request(model, () =>
      client.responses.parse({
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
    if (response.status !== undefined && response.status !== "completed")
      throw new Error(cutShortMessage(response));
    const checked = schema.safeParse(response.output_parsed);
    if (!checked.success) throw new Error(UNREADABLE_ANSWER_MESSAGE);
    return checked.data;
  };
};
