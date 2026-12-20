import assert from "node:assert/strict";
import { describe, it } from "node:test";
import OpenAI from "openai";
import { z } from "zod";
import {
  apiFailureMessage,
  OPENAI_CONNECTION_ADVICE,
  UNREADABLE_ANSWER_MESSAGE,
  type ApiFailureKind,
} from "../src/core/apiFailure.js";
import { createOpenAiGenerator } from "../src/node/llmOpenAi.js";
import { classifyOpenAiError } from "../src/node/openAiErrors.js";

const schema = z.object({ answer: z.number(), note: z.string() });
const PROMPT = { system: "指示", user: "本文" };
const KEY = { OPENAI_API_KEY: "sk-test" };

type Sent = { url: string; body: Record<string, unknown> };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const message = (content: object[]) => ({
  type: "message",
  id: "msg_1",
  status: "completed",
  role: "assistant",
  content,
});

const responseBody = (output: object[], status = "completed", reason: string | null = null) => ({
  id: "resp_1",
  object: "response",
  created_at: 0,
  status,
  model: "m",
  output,
  incomplete_details: reason === null ? null : { reason },
});

const textReply = (text: string) =>
  responseBody([message([{ type: "output_text", text, annotations: [] }])]);

// A fetch that answers every request with one body and keeps what was sent.
const fakeFetch = (reply: object, status = 200) => {
  const sent: Sent[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const body: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
    sent.push({ url: String(input), body: isRecord(body) ? body : {} });
    return new Response(JSON.stringify(reply), {
      status,
      headers: { "content-type": "application/json" },
    });
  };
  return { sent, fetch };
};

const generate = (reply: object, env: Record<string, string> = KEY, status = 200) => {
  const fake = fakeFetch(reply, status);
  const run = () => createOpenAiGenerator("m-1", { env, fetch: fake.fetch })(schema, PROMPT);
  return { ...fake, run };
};

describe("createOpenAiGenerator", () => {
  it("returns the answer that matches the schema", async () => {
    const { run } = generate(textReply('{"answer":42,"note":"x"}'));
    assert.deepEqual(await run(), { answer: 42, note: "x" });
  });

  it("sends the instructions, the text, a strict schema and high reasoning", async () => {
    const { run, sent } = generate(textReply('{"answer":1,"note":"y"}'));
    await run();
    const [request] = sent;
    assert.match(request?.url ?? "", /^https:\/\/api\.openai\.com\/v1\/responses/);
    const body = request?.body ?? {};
    assert.equal(body.model, "m-1");
    assert.equal(body.instructions, "指示");
    assert.equal(body.input, "本文");
    assert.deepEqual(body.reasoning, { effort: "high" });
    const text = body.text;
    const format = isRecord(text) && isRecord(text.format) ? text.format : {};
    assert.equal(format.type, "json_schema");
    assert.equal(format.strict, true);
  });

  it("sends to OPENAI_BASE_URL without OpenAI's reasoning setting", async () => {
    const { run, sent } = generate(textReply('{"answer":1,"note":"y"}'), {
      ...KEY,
      OPENAI_BASE_URL: "http://localhost:9/v1",
    });
    await run();
    assert.match(sent[0]?.url ?? "", /^http:\/\/localhost:9\/v1\/responses/);
    assert.equal("reasoning" in (sent[0]?.body ?? {}), false);
  });

  it("says the model refused, with its reason", async () => {
    const { run } = generate(responseBody([message([{ type: "refusal", refusal: "できません" }])]));
    await assert.rejects(run, /言語モデルが回答を断りました: できません/);
  });

  it("says the answer was cut short", async () => {
    const { run } = generate(responseBody([], "incomplete", "max_output_tokens"));
    await assert.rejects(run, /途中で終わりました（max_output_tokens）/);
  });

  it("does not accept an answer outside the schema", async () => {
    await Promise.all(
      ["{}", '{"answer":"x","note":"y"}'].map((text) =>
        assert.rejects(generate(textReply(text)).run),
      ),
    );
    const { run } = generate(responseBody([]));
    await assert.rejects(run, { message: UNREADABLE_ANSWER_MESSAGE });
  });

  it("names the OpenAI API and keeps its reason when a request fails", async () => {
    const { run } = generate({ error: { message: "Incorrect API key", type: "x" } }, KEY, 401);
    await assert.rejects(run, (error: Error) => {
      assert.match(
        error.message,
        /^OpenAI API（m-1）の呼び出しに失敗しました: .*Incorrect API key/,
      );
      assert.match(error.message, /OPENAI_API_KEY/);
      assert.ok(!error.message.includes("sk-test"), error.message);
      return true;
    });
  });
});

const statusError = (status: number, text: string) =>
  OpenAI.APIError.generate(status, { error: { message: text } }, text, new Headers());

describe("classifyOpenAiError", () => {
  const cases: [string, unknown, ApiFailureKind][] = [
    ["connection", new OpenAI.APIConnectionError({ message: "refused" }), "connection"],
    ["timeout", new OpenAI.APIConnectionTimeoutError(), "connection"],
    ["401", statusError(401, "x"), "credentials"],
    ["403", statusError(403, "x"), "rejected"],
    ["429", statusError(429, "x"), "rate-limit"],
    ["400", statusError(400, "x"), "rejected"],
    ["500", statusError(500, "x"), "server"],
    ["503", statusError(503, "x"), "server"],
    ["plain error", new Error("x"), "unknown"],
    ["not an error", "x", "unknown"],
  ];
  cases.forEach(([name, error, kind]) => {
    it(name, () => assert.equal(classifyOpenAiError(error).kind, kind));
  });

  it("gives OpenAI's address advice for a connection failure", () => {
    const text = apiFailureMessage(
      "m",
      classifyOpenAiError(new OpenAI.APIConnectionError({ message: "refused" })),
      "openai",
    );
    assert.ok(text.includes(OPENAI_CONNECTION_ADVICE), text);
    assert.ok(!text.includes("ANTHROPIC"), text);
  });
});
