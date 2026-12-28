import { z } from "zod";
import { createApiGenerator } from "../src/node/llm.js";
import { createOpenAiGenerator } from "../src/node/llmOpenAi.js";

// The two API generators, each answering with `raw` exactly as written, for text-level checks.
const PROMPT = { system: "指示", user: "本文" };

const jsonResponse = (body: string): Response =>
  new Response(body, { status: 200, headers: { "content-type": "application/json" } });

const openAiBody = (raw: string): string =>
  JSON.stringify({
    id: "resp_1",
    object: "response",
    created_at: 0,
    status: "completed",
    model: "m",
    incomplete_details: null,
    output: [
      {
        type: "message",
        id: "msg_1",
        status: "completed",
        role: "assistant",
        content: [{ type: "output_text", text: raw, annotations: [] }],
      },
    ],
  });

const anthropicBody = (raw: string): string =>
  JSON.stringify({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "m",
    content: [{ type: "text", text: raw }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  });

export const askOpenAi = <Schema extends z.ZodType>(
  schema: Schema,
  raw: string,
): Promise<z.infer<Schema>> =>
  createOpenAiGenerator("m-1", {
    env: { OPENAI_API_KEY: "sk-test" },
    fetch: async () => jsonResponse(openAiBody(raw)),
  })(schema, PROMPT);

export const askAnthropic = async <Schema extends z.ZodType>(
  schema: Schema,
  raw: string,
): Promise<z.infer<Schema>> => {
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-key";
  try {
    return await createApiGenerator("m-1", async () => jsonResponse(anthropicBody(raw)))(
      schema,
      PROMPT,
    );
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved;
  }
};
