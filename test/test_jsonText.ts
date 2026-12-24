import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractJsonText } from "../src/core/backend.js";
import { createRandom, seedFromEnv } from "./helpers.js";

describe("extractJsonText reads strings as strings", () => {
  it("keeps an answer that quotes a fenced object", () => {
    const answer = '{"examples":[{"id":"e1","unsupported":["```{}```"]}]}';
    assert.equal(extractJsonText(answer), answer);
    assert.equal(extractJsonText(`答えです: ${answer} 以上`), answer);
    assert.equal(extractJsonText(`\`\`\`json\n${answer}\n\`\`\``), answer);
  });

  it("does not count braces or escaped quotes inside strings", () => {
    const answer = '{"a":"}","b":"\\"{","c":{"d":"x"}}';
    assert.equal(extractJsonText(`前置き ${answer} 後ろ }`), answer);
  });

  it("skips an earlier brace pair that is not JSON", () => {
    assert.equal(extractJsonText('注: {a} 答え {"a":1}'), '{"a":1}');
  });
});

describe("extractJsonText with fenced blocks", () => {
  it("takes the first fenced answer, not a later block", () => {
    const text = '```json {"questions":[]}```\nNote\n```json\n{}\n```';
    assert.equal(extractJsonText(text), '{"questions":[]}');
  });

  it("prefers the fenced block to an object in the prose before it", () => {
    assert.equal(extractJsonText('例: {"x":1}\n```json\n{"a":1}\n```'), '{"a":1}');
  });

  it("cuts out the first fenced block as before when nothing reads as JSON", () => {
    assert.equal(extractJsonText("```json\n{bad}\n```\n{"), "{bad}");
  });
});

const GENERATED_ANSWERS = 300;
const STRING_PIECES = ["```", "```json", "{", "}", '\\"', "\\\\", "答え", " ", "\\n", "[]"];
const WRAPPERS: ((json: string) => string)[] = [
  (json) => json,
  (json) => `答えです: ${json}`,
  (json) => `\`\`\`json\n${json}\n\`\`\``,
  (json) => `説明 {メモ}\n\`\`\`\n${json}\n\`\`\`\n以上`,
];

describe("extractJsonText over generated answers", () => {
  it("returns exactly the one object, whatever its strings hold", () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];
    Array.from({ length: GENERATED_ANSWERS }, () => {
      const phrases = Array.from({ length: 1 + Math.floor(random() * 3) }, () =>
        Array.from({ length: Math.floor(random() * 5) }, () => pick(STRING_PIECES)).join(""),
      );
      const json = JSON.stringify({ examples: [{ id: "e1", unsupported: phrases }] });
      const text = pick(WRAPPERS)(json);
      assert.equal(extractJsonText(text), json, `seed ${seed}: ${text}`);
    });
  });
});
