import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { extractJsonText } from "../src/core/backend.js";
import { parseAnswerText, wholeJsonText } from "../src/core/claudeOutput.js";
import { createRandom, seedFromEnv } from "./helpers.js";

describe("wholeJsonText", () => {
  const answer = '{"u":["```",{"examples":[]},"```"],"v":"{x}"}';

  it("reads an answer that is one JSON object whole, bare or in one fenced block", () => {
    assert.equal(wholeJsonText(`  ${answer}\n`), answer);
    assert.equal(wholeJsonText(`\`\`\`json\n${answer}\n\`\`\``), answer);
    assert.equal(wholeJsonText(`\`\`\`\n${answer}\n\`\`\`\n`), answer);
  });

  it("leaves prose, arrays and broken JSON to the usual reading", () => {
    assert.equal(wholeJsonText(`答え: ${answer}`), null);
    assert.equal(wholeJsonText('[{"a":1}]'), null);
    assert.equal(wholeJsonText('{"a":1'), null);
    assert.equal(wholeJsonText(`\`\`\`json\n${answer}\n\`\`\`\n以上`), null);
  });
});

const schema = z.object({ items: z.array(z.string()) });
const PIECES = ["答え", " ", "x", "{y}", "[]", "\\n", '\\"', "a b"];
const WRAPPERS: ((json: string) => string)[] = [
  (json) => json,
  (json) => ` \n${json}\n `,
  (json) => `答えです: ${json} 以上`,
  (json) => `\`\`\`json\n${json}\n\`\`\``,
  (json) => `\`\`\`json ${json}\`\`\``,
  (json) => `説明\n\`\`\`\n${json}\n\`\`\`\n以上`,
  (json) => `[${json}]`,
  (json) => `${json}}`,
];
const GENERATED_ANSWERS = 400;

const usualReading = (text: string) => {
  const jsonText = extractJsonText(text);
  if (jsonText === null) return "none";
  try {
    const parsed = schema.safeParse(JSON.parse(jsonText));
    return parsed.success ? parsed.data : "schema";
  } catch {
    return "json";
  }
};

describe("parseAnswerText over generated answers without backticks in their strings", () => {
  it("reads them exactly as the usual reading does", () => {
    const seed = seedFromEnv();
    console.log(`TADASHI_TEST_SEED=${seed}`);
    const random = createRandom(seed);
    const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];
    Array.from({ length: GENERATED_ANSWERS }, () => {
      const items = Array.from({ length: Math.floor(random() * 3) }, () =>
        Array.from({ length: Math.floor(random() * 4) }, () => pick(PIECES)).join(""),
      );
      const text = pick(WRAPPERS)(JSON.stringify({ items }));
      const result = parseAnswerText(schema, text);
      const usual = usualReading(text);
      assert.deepEqual(
        result.ok ? result.value : "failed",
        typeof usual === "string" ? "failed" : usual,
        `seed ${seed}: ${text}`,
      );
    });
  });
});
