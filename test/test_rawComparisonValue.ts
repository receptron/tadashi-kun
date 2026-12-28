import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UNREADABLE_ANSWER_MESSAGE } from "../src/core/apiFailure.js";
import {
  parseClaudeOutput,
  parseClaudeStructuredOutput,
  parseWholeAnswer,
  type ParseResult,
} from "../src/core/claudeOutput.js";
import { formalizationReplySchema, type FormalizationReply } from "../src/core/schema.js";
import { createApiGenerator } from "../src/node/llm.js";
import { createOpenAiGenerator } from "../src/node/llmOpenAi.js";

// Written as text throughout: as a JS number it would already be 6.
const FRACTION = "5.9999999999999999";
const INTEGER = "6";
const PROMPT = { system: "指示", user: "本文" };

const rawReply = (token: string): string =>
  `{"entity":"出張","quantities":[{"id":"Fare","label":"交通費","unit":"円"}],"predicates":[{"id":"Over","label":"交通費が6円を超える","comparison":{"quantity":"Fare","operator":">","value":${token}}}],"rules":[],"assumptions":[],"limitations":[]}`;

const comparedValue = (reply: FormalizationReply): number | undefined =>
  reply.predicates[0]?.comparison?.value;

const TEXT_PATHS: [string, (raw: string) => ParseResult<FormalizationReply>][] = [
  [
    "claude result text",
    (raw) => parseClaudeOutput(formalizationReplySchema, `{"result":${JSON.stringify(raw)}}`),
  ],
  [
    "claude structured output",
    (raw) => {
      const read = parseClaudeStructuredOutput(
        formalizationReplySchema,
        `{"type":"result","structured_output":${raw}}`,
      );
      return "refused" in read ? { ok: false, error: read.refused, retryHint: "" } : read;
    },
  ],
  ["codex and openai answer text", (raw) => parseWholeAnswer(formalizationReplySchema, raw)],
];

describe("a fractional compared value in a formula reply", () => {
  it("is rounded by JSON.parse, so only the text shows it", () => {
    const parsed = formalizationReplySchema.parse(JSON.parse(rawReply(FRACTION)));
    assert.equal(comparedValue(parsed), 6);
  });

  TEXT_PATHS.forEach(([name, read]) => {
    it(`is refused on the ${name} path, while an integer is read`, () => {
      const refused = read(rawReply(FRACTION));
      assert.equal(refused.ok, false);
      assert.match(
        refused.ok ? "" : refused.error,
        /比較の値「5\.9999999999999999」が整数ではありません/,
      );
      const accepted = read(rawReply(INTEGER));
      assert.ok(accepted.ok);
      assert.equal(comparedValue(accepted.value), 6);
    });
  });
});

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

const openAi = (raw: string) =>
  createOpenAiGenerator("m-1", {
    env: { OPENAI_API_KEY: "sk-test" },
    fetch: async () => jsonResponse(openAiBody(raw)),
  })(formalizationReplySchema, PROMPT);

const anthropic = async (raw: string) => {
  const saved = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = "test-key";
  try {
    return await createApiGenerator("m-1", async () => jsonResponse(anthropicBody(raw)))(
      formalizationReplySchema,
      PROMPT,
    );
  } finally {
    if (saved === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = saved;
  }
};

describe("a fractional compared value from an API", () => {
  (
    [
      ["OpenAI", openAi],
      ["Anthropic, whose library parses the answer itself", anthropic],
    ] as const
  ).forEach(([name, ask]) => {
    it(`stops as an unreadable answer from ${name}, while an integer is read`, async () => {
      await assert.rejects(ask(rawReply(FRACTION)), { message: UNREADABLE_ANSWER_MESSAGE });
      assert.equal(comparedValue(await ask(rawReply(INTEGER))), 6);
    });
  });
});
