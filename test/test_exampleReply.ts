import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { parseClaudeOutput, parseWholeAnswer } from "../src/core/claudeOutput.js";
import { exampleGenerationSchema, normalizeExampleReply } from "../src/core/exampleReply.js";
import { answerWithRetry } from "../src/node/commandAnswer.js";
import { createOpenAiGenerator } from "../src/node/llmOpenAi.js";
import { zodTextFormat } from "openai/helpers/zod";
import { exampleReplySchema } from "../src/core/exampleTranslation.js";

const IDS = ["e1", "e2"];
const literal = { predicate: "Applied", negated: false };
const complete = (id: string) => ({
  id,
  premise: [literal],
  expected: [{ index: 0, literal }],
  unsupported: [],
});
const refusal = (id: string, phrase: string) => ({
  id,
  premise: [],
  expected: [],
  unsupported: [phrase],
});
const halfIndex = { ...complete("e1"), expected: [{ index: 0.5, literal }] };

const parsedIds = (raw: unknown) => {
  const result = parseWholeAnswer(exampleGenerationSchema(IDS), JSON.stringify(raw));
  assert.ok(result.ok, JSON.stringify(result));
  return result.value.examples;
};

describe("exampleGenerationSchema keeps a refusal", () => {
  it("beside a duplicate whose result number is not whole, in either order", () => {
    [
      [refusal("e1", "部長の承認"), halfIndex],
      [halfIndex, refusal("e1", "部長の承認")],
    ].forEach((examples) =>
      assert.deepEqual(parsedIds({ examples }), [refusal("e1", "部長の承認")]),
    );
  });

  it("given only an id and the words", () => {
    assert.deepEqual(parsedIds({ examples: [{ id: "e1", unsupported: ["部長の承認"] }] }), [
      refusal("e1", "部長の承認"),
    ]);
  });

  it("beside a malformed answer for another example, which is left out", () => {
    const malformed = { id: "e2", premise: [{ predicate: 3 }], expected: [], unsupported: [] };
    assert.deepEqual(parsedIds({ examples: [refusal("e1", "承認"), malformed] }), [
      refusal("e1", "承認"),
    ]);
  });

  it("over a complete answer for the same example, in either order", () => {
    [
      [refusal("e1", "承認"), complete("e1")],
      [complete("e1"), refusal("e1", "承認")],
    ].forEach((examples) => assert.deepEqual(parsedIds({ examples }), [refusal("e1", "承認")]));
  });

  it("whose own scene is not well formed", () => {
    const examples = [
      { id: "e1", premise: [{ predicate: 3 }], expected: "x", unsupported: ["承認"] },
    ];
    assert.deepEqual(parsedIds({ examples }), [refusal("e1", "承認")]);
  });

  it("joining the words of several refusals once each", () => {
    const examples = [refusal("e1", "承認"), refusal("e1", "部長"), refusal("e1", "承認")];
    assert.deepEqual(parsedIds({ examples })[0].unsupported, ["承認", "部長"]);
  });

  it("through the claude command's envelope too", () => {
    const stdout = JSON.stringify({
      result: JSON.stringify({ examples: [refusal("e1", "承認"), halfIndex] }),
    });
    const result = parseClaudeOutput(exampleGenerationSchema(IDS), stdout);
    assert.ok(result.ok);
    assert.deepEqual(result.value.examples, [refusal("e1", "承認")]);
  });
});

describe("exampleGenerationSchema without a refusal", () => {
  it("keeps one well-formed answer and leaves out ids answered twice or badly", () => {
    const examples = [complete("e1"), complete("e1"), halfIndex, complete("e2"), complete("e9")];
    assert.deepEqual(parsedIds({ examples }), [complete("e2")]);
    assert.deepEqual(parsedIds({ examples: [complete("e1"), halfIndex] }), []);
  });

  it("does not pick one of two well-formed answers for the same example", () => {
    assert.deepEqual(parsedIds({ examples: [complete("e1"), complete("e1")] }), []);
  });

  it("keeps the words of a refusal whose list also holds something else", () => {
    const examples = [{ id: "e1", unsupported: ["承認", 3, null] }];
    assert.deepEqual(parsedIds({ examples })[0].unsupported, ["承認"]);
  });

  it("ignores answers, refusals included, for examples it did not ask about", () => {
    assert.deepEqual(parsedIds({ examples: [refusal("e9", "承認"), complete("e2")] }), [
      complete("e2"),
    ]);
  });

  it("leaves an answer it cannot read as it is, so the strict schema refuses it", () => {
    assert.equal(normalizeExampleReply("答え", IDS), "答え");
    const result = parseWholeAnswer(exampleGenerationSchema(IDS), JSON.stringify({ items: [] }));
    assert.equal(result.ok, false);
  });

  it("gives every backend the same schema as the strict reply shape", () => {
    const wrapped = exampleGenerationSchema(IDS);
    assert.deepEqual(z.toJSONSchema(wrapped), z.toJSONSchema(exampleReplySchema));
    assert.deepEqual(
      zodTextFormat(wrapped, "answer").schema,
      zodTextFormat(exampleReplySchema, "answer").schema,
    );
    assert.deepEqual(
      betaZodOutputFormat(wrapped).schema,
      betaZodOutputFormat(exampleReplySchema).schema,
    );
  });

  it("still tells the model the strict shape: arrays required, whole result numbers", () => {
    const wire = JSON.stringify(z.toJSONSchema(exampleGenerationSchema(IDS)));
    assert.match(wire, /"required":\["id","premise","expected","unsupported"\]/);
    assert.match(wire, /"index":\{[^}]*"type":"integer"/);
  });
});

describe("answerWithRetry with exampleGenerationSchema", () => {
  const callsFor = async (answers: unknown[]) => {
    const asked: (string | null)[] = [];
    const value = await answerWithRetry(
      async (previousError) => {
        asked.push(previousError);
        return parseWholeAnswer(exampleGenerationSchema(IDS), JSON.stringify(answers.shift()));
      },
      (error) => new Error(error),
    );
    return { value, calls: asked.length };
  };

  it("does not ask again when a refusal comes with a malformed sibling", async () => {
    const { value, calls } = await callsFor([
      { examples: [refusal("e1", "承認"), halfIndex] },
      { examples: [complete("e1")] },
    ]);
    assert.equal(calls, 1);
    assert.deepEqual(value.examples, [refusal("e1", "承認")]);
  });
});

describe("exampleGenerationSchema through the API backends", () => {
  const raw = JSON.stringify({ examples: [refusal("e1", "承認"), halfIndex] });

  it("keeps a refusal through the OpenAI reply reader", async () => {
    const reply = {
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
    };
    const fetch: typeof globalThis.fetch = async () =>
      new Response(JSON.stringify(reply), { headers: { "content-type": "application/json" } });
    const generate = createOpenAiGenerator("m", { env: { OPENAI_API_KEY: "sk-test" }, fetch });
    const value = await generate(exampleGenerationSchema(IDS), { system: "s", user: "u" });
    assert.deepEqual(value.examples, [refusal("e1", "承認")]);
  });

  it("keeps a refusal through the Anthropic output format, which still asks for the strict shape", () => {
    const format = betaZodOutputFormat(exampleGenerationSchema(IDS));
    assert.deepEqual(format.parse(raw).examples, [refusal("e1", "承認")]);
    assert.match(
      JSON.stringify(format.schema),
      /"required":\["id","premise","expected","unsupported"\]/,
    );
  });
});

describe("exampleGenerationSchema through the claude command and its retry", () => {
  const quoted = { id: "e1", premise: [], expected: [], unsupported: ["```abc```"] };
  const callsFor = async (firstResult: string) => {
    const results = [firstResult, JSON.stringify({ examples: [complete("e1")] })];
    const calls = { count: 0 };
    const value = await answerWithRetry(
      async () => {
        calls.count += 1;
        const stdout = JSON.stringify({ result: results.shift() });
        return parseClaudeOutput(exampleGenerationSchema(["e1"]), stdout);
      },
      (error) => new Error(error),
    );
    return { value, calls: calls.count };
  };

  it("keeps a refusal that quotes backticks, bare or in a fenced block", async () => {
    const answer = JSON.stringify({ examples: [quoted] });
    const quotedObject = JSON.stringify({ examples: [{ ...quoted, unsupported: ["```{}```"] }] });
    await Promise.all(
      [
        answer,
        `\`\`\`json\n${answer}\n\`\`\``,
        quotedObject,
        JSON.stringify({
          examples: [
            { id: "e1", unsupported: ["```abc```"] },
            { id: "e1", premise: ["```", { examples: [] }, "```"] },
          ],
        }),
      ].map(async (firstResult) => {
        const { value, calls } = await callsFor(firstResult);
        assert.equal(calls, 1);
        assert.equal(value.examples[0].premise.length, 0);
        assert.equal(value.examples[0].unsupported.length, 1);
      }),
    );
  });
});
