import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { z } from "zod";
import { parseAnswerText } from "../src/core/claudeOutput.js";
import { answerWithRetry, commandPrompt } from "../src/node/commandAnswer.js";

const schema = z.object({ answer: z.number() });

type Asked = { previousErrors: (string | null)[] };

// Hands out the answers in order, reading each the way the claude command's answer is read.
const answering = (answers: string[], asked: Asked) => async (previousError: string | null) => {
  asked.previousErrors.push(previousError);
  return parseAnswerText(schema, answers[asked.previousErrors.length - 1] ?? "");
};

const giveUp = (error: string) => new Error(`諦めました: ${error}`);

describe("answerWithRetry with the JSON-only rule", () => {
  it("asks once more when prose with a stray brace wraps the answer, and uses the second", async () => {
    const asked: Asked = { previousErrors: [] };
    const answers = ['記号 { は使えません。答え: {"answer":1}', '{"answer":2}'];
    assert.deepEqual(await answerWithRetry(answering(answers, asked), giveUp), { answer: 2 });
    assert.equal(asked.previousErrors.length, 2);
    assert.equal(asked.previousErrors[0], null);
    assert.match(asked.previousErrors[1] ?? "", /JSON として読めません/u);
  });

  it("stops after two unreadable answers and says why", async () => {
    const asked: Asked = { previousErrors: [] };
    const answers = ["例: {} のあとに答え", "答えは書けません"];
    await assert.rejects(
      answerWithRetry(answering(answers, asked), giveUp),
      /諦めました: 答えに JSON が見つかりません/u,
    );
    assert.equal(asked.previousErrors.length, 2);
  });

  it("uses an answer that is one JSON object whole at once, braces and fences inside or not", async () => {
    const asked: Asked = { previousErrors: [] };
    const whole = '{"answer":3,"note":"``` と { と } は文字です"}';
    const answer = await answerWithRetry(
      answering([`\`\`\`json\n${whole}\n\`\`\``], asked),
      giveUp,
    );
    assert.deepEqual(answer, { answer: 3 });
    assert.equal(asked.previousErrors.length, 1);
  });
});

describe("commandPrompt", () => {
  const prompt = { system: "指示", user: "問い" };

  it("asks for JSON alone, with the schema", () => {
    const text = commandPrompt(schema, prompt, null);
    assert.match(text, /JSON だけを返してください/u);
    assert.ok(text.includes(JSON.stringify(z.toJSONSchema(schema))), text);
    assert.ok(!text.includes("前回の答え"), text);
  });

  it("names why the previous answer was refused when asking again", () => {
    assert.match(
      commandPrompt(schema, prompt, "答えに JSON が見つかりません"),
      /前回の答えは次の理由で受け付けられませんでした。直して返してください: 答えに JSON が見つかりません/u,
    );
  });
});
