import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { extractJsonText } from "../src/core/backend.js";
import { parseAnswerText, type ParseResult } from "../src/core/claudeOutput.js";
import { jsonObjectCandidates } from "../src/core/jsonText.js";
import { createRandom, seedFromEnv } from "./helpers.js";

const texts = (text: string): string[] =>
  jsonObjectCandidates(text).map((candidate) => candidate.text);

describe("jsonObjectCandidates", () => {
  it("gives the outermost objects in order, reading strings as strings", () => {
    const answer = '{"a":"}","b":"\\"{","c":{"d":"```{}```"}}';
    assert.deepEqual(texts(`例: {"x":1} 答え ${answer} 以上 }`), ['{"x":1}', answer]);
  });

  it("still finds objects after a brace in prose that never closes", () => {
    assert.deepEqual(texts('記号 { は使えません。\n{"a":1}'), ['{"a":1}']);
  });

  it("skips brace pairs that are not JSON", () => {
    assert.deepEqual(texts('注: {a} 答え {"a":1}'), ['{"a":1}']);
    assert.deepEqual(texts("{bad"), []);
  });
});

const schema = z.object({ answer: z.number() });
const valueOf = (result: ParseResult<{ answer: number }>): number | string =>
  result.ok ? result.value.answer : result.error;

describe("parseAnswerText", () => {
  it("reads the first fenced block first, as before", () => {
    const text = '例: {"answer":0}\n```json\n{"answer":1}\n```\n```json\n{"answer":2}\n```';
    assert.equal(valueOf(parseAnswerText(schema, text)), 1);
  });

  it("tries the other objects only when that fails", () => {
    assert.equal(valueOf(parseAnswerText(schema, '{"answer":3,"note":"```{}```"}')), 3);
    assert.equal(valueOf(parseAnswerText(schema, '{"x":1}\n{"answer":4}')), 4);
    assert.equal(valueOf(parseAnswerText(schema, '記号 { は使えません。\n{"answer":5}')), 5);
  });

  it("keeps the first-fenced reading's error when nothing is accepted", () => {
    assert.match(
      String(valueOf(parseAnswerText(schema, "```json\n{bad}\n```"))),
      /JSON として読めません/,
    );
    assert.equal(valueOf(parseAnswerText(schema, "no json")), "答えに JSON が見つかりません");
  });
});

const GENERATED_ANSWERS = 300;
const STRING_PIECES = ["```", "```json", "{", "}", '\\"', "\\\\", "答え", " ", "\\n", "[]"];
const WRAPPERS: ((json: string) => string)[] = [
  (json) => json,
  (json) => `答えです: ${json}`,
  (json) => `\`\`\`json\n${json}\n\`\`\``,
  (json) => `説明 {メモ}\n\`\`\`\n${json}\n\`\`\`\n以上`,
  (json) => `記号 { と "\`\`\`" は使えません。\n${json}`,
  (json) => `例: {"marker":"\`\`\`"}\n${json}`,
];
const answerSchema = z.object({
  examples: z.array(z.object({ unsupported: z.array(z.string()) })),
});

describe("parseAnswerText over generated answers", () => {
  it("returns the answer, whatever its strings hold and whatever surrounds it", () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];
    Array.from({ length: GENERATED_ANSWERS }, () => {
      const phrases = Array.from({ length: 1 + Math.floor(random() * 3) }, () =>
        Array.from({ length: Math.floor(random() * 5) }, () => pick(STRING_PIECES)).join(""),
      );
      const value = { examples: [{ unsupported: phrases }] };
      const text = pick(WRAPPERS)(JSON.stringify(value));
      const result = parseAnswerText(answerSchema, text);
      assert.ok(result.ok, `seed ${seed}: ${text}`);
      assert.deepEqual(result.value, value, `seed ${seed}: ${text}`);
    });
  });
});

describe("jsonObjectCandidates on long answers", () => {
  it("stays fast with many brace pairs or deep nesting before the answer", () => {
    const answer = '{"answer":6}';
    [`${"{x}".repeat(20000)}${answer}`, `${"{".repeat(5000)}x${"}".repeat(5000)}${answer}`].forEach(
      (text) => {
        const started = performance.now();
        jsonObjectCandidates(text);
        assert.ok(performance.now() - started < 1000);
      },
    );
    assert.equal(valueOf(parseAnswerText(schema, `${"{x}".repeat(20000)}${answer}`)), 6);
  });
});

describe("extractJsonText", () => {
  it("is unchanged: the first fenced block, or the outermost braces", () => {
    assert.equal(extractJsonText('{"u":["```{}```"]}'), "{}");
  });
});
