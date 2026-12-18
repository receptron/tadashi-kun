import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import type { GenerateJson } from "../src/node/llm.js";
import { askedBeforeFirstSend, isSendDeclined, SendDeclined } from "../src/node/sendGate.js";

const SCHEMA = z.object({ value: z.number() });
const PROMPT = { system: "s", user: "u" };

const counting = (): { generate: GenerateJson; calls: () => number } => {
  const seen = { calls: 0 };
  const generate: GenerateJson = async (schema) => {
    seen.calls += 1;
    return schema.parse({ value: seen.calls });
  };
  return { generate, calls: () => seen.calls };
};

describe("askedBeforeFirstSend", () => {
  it("asks once, at the first request, and then sends every request", async () => {
    const model = counting();
    const asked = { count: 0 };
    const gated = askedBeforeFirstSend(model.generate, async () => {
      asked.count += 1;
      return true;
    });
    assert.equal(asked.count, 0);
    const replies = await Promise.all([gated(SCHEMA, PROMPT), gated(SCHEMA, PROMPT)]);
    await gated(SCHEMA, PROMPT);
    assert.equal(asked.count, 1);
    assert.equal(model.calls(), 3);
    assert.deepEqual(replies.map((reply) => reply.value).sort(), [1, 2]);
  });

  it("sends nothing and keeps refusing once the reader declines", async () => {
    const model = counting();
    const asked = { count: 0 };
    const gated = askedBeforeFirstSend(model.generate, async () => {
      asked.count += 1;
      return false;
    });
    await assert.rejects(gated(SCHEMA, PROMPT), SendDeclined);
    await assert.rejects(gated(SCHEMA, PROMPT), SendDeclined);
    assert.equal(model.calls(), 0);
    assert.equal(asked.count, 1);
  });
});

describe("isSendDeclined", () => {
  it("finds the decline itself or anywhere in the cause chain", () => {
    const wrapped = new Error("区切り 2/3 で止まりました", { cause: new SendDeclined() });
    assert.equal(isSendDeclined(new SendDeclined()), true);
    assert.equal(isSendDeclined(new Error("outer", { cause: wrapped })), true);
  });

  it("is false for other errors and for values that are not errors", () => {
    [
      new Error("x"),
      new Error("x", { cause: new Error("y") }),
      "declined",
      null,
      undefined,
    ].forEach((value) => assert.equal(isSendDeclined(value), false));
    assert.equal(isSendDeclined({ cause: new SendDeclined() }), false);
  });
});
