import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { parseWholeAnswer } from "../src/core/claudeOutput.js";

const schema = z.object({ questions: z.array(z.object({ question: z.string() })) });

describe("parseWholeAnswer", () => {
  it("reads the whole text as the answer", () => {
    assert.deepEqual(parseWholeAnswer(schema, ' {"questions":[]}\n'), {
      ok: true,
      value: { questions: [] },
    });
  });

  it("returns what the schema gives back, not the JSON as written", () => {
    assert.deepEqual(parseWholeAnswer(schema, '{"questions":[],"extra":1}'), {
      ok: true,
      value: { questions: [] },
    });
  });

  it("keeps a fenced block that is part of a string", () => {
    const question = "次の ```x``` は何ですか";
    assert.deepEqual(parseWholeAnswer(schema, JSON.stringify({ questions: [{ question }] })), {
      ok: true,
      value: { questions: [{ question }] },
    });
  });

  it("does not cut an answer out of something larger", () => {
    ['[{"questions":[]}]', 'こたえ: {"questions":[]}', '```json\n{"questions":[]}\n```'].forEach(
      (text) => assert.equal(parseWholeAnswer(schema, text).ok, false, text),
    );
  });

  it("says why it could not read the answer", () => {
    assert.deepEqual(parseWholeAnswer(schema, "  "), {
      ok: false,
      error: "答えに JSON が見つかりません",
      retryHint: "答えに JSON が見つかりませんでした。",
    });
    assert.match(JSON.stringify(parseWholeAnswer(schema, "{x")), /JSON として読めません/);
    assert.match(JSON.stringify(parseWholeAnswer(schema, '{"questions":42}')), /questions/);
  });
});
