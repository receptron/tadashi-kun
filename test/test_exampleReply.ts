import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { parseClaudeOutput, parseWholeAnswer } from "../src/core/claudeOutput.js";
import { exampleGenerationSchema, normalizeExampleReply } from "../src/core/exampleReply.js";
import { answerWithRetry } from "../src/node/commandAnswer.js";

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

  it("leaves an answer it cannot read as it is, so the strict schema refuses it", () => {
    assert.equal(normalizeExampleReply("答え", IDS), "答え");
    const result = parseWholeAnswer(exampleGenerationSchema(IDS), JSON.stringify({ items: [] }));
    assert.equal(result.ok, false);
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
